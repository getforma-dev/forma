//! The rules of AG-UI 1.0 from the reader's side, written from the standard's
//! text and not from the producer. It expands chunks first and then judges the
//! explicit events, as `basic/processing.mdx` orders it. It works on JSON.

use std::collections::{BTreeMap, BTreeSet};

use forma_ag_ui::check::check;
use forma_ag_ui::schema::{EVENT, SCHEMA};
use serde_json::{json, Value};

#[derive(Debug, Clone)]
pub(crate) struct Reader {
    page_tools: Vec<String>,
    /// The standard ends a chunk stream at an explicit event "in the item's
    /// lane". A content or end event may leave its owner out, and the text does
    /// not say whose lane it is then in: the main run's, or also its opener's.
    pub(crate) opener_lane_too: bool,
    phase: &'static str,
    ids: (Value, Value),
    /// One chunk stream for each lane: its START event.
    lanes: BTreeMap<String, Value>,
    /// Open entities by `family/id`, with their START event.
    open: BTreeMap<String, Value>,
    /// Every START the page has seen, open or closed.
    seen: BTreeMap<String, Value>,
    calls: Vec<String>,
    results: BTreeSet<String>,
    state: Value,
    activities: BTreeMap<String, (Value, Value)>,
    /// The text of each message and the arguments of each call, by `text/id` and `call/id`.
    texts: BTreeMap<String, String>,
}

fn text<'a>(event: &'a Value, name: &str) -> &'a str {
    event[name].as_str().unwrap_or("")
}

impl Reader {
    pub(crate) fn new(page_tools: &[&str], state: Value) -> Self {
        Self {
            page_tools: page_tools.iter().map(|tool| (*tool).to_owned()).collect(),
            opener_lane_too: false,
            phase: "before",
            ids: (Value::Null, Value::Null),
            lanes: BTreeMap::new(),
            open: BTreeMap::new(),
            seen: BTreeMap::new(),
            calls: Vec::new(),
            results: BTreeSet::new(),
            state,
            activities: BTreeMap::new(),
            texts: BTreeMap::new(),
        }
    }

    pub(crate) fn is_over(&self) -> bool {
        matches!(self.phase, "finished" | "failed")
    }

    /// The state the page has now.
    #[allow(dead_code)] // not every test asks
    pub(crate) fn state(&self) -> &Value {
        &self.state
    }

    /// The text of a message (`text/id`) or the arguments of a call (`call/id`) that the page has been sent.
    #[allow(dead_code)]
    pub(crate) fn shown(&self, key: &str) -> Option<&str> {
        self.texts.get(key).map(String::as_str)
    }

    /// Every text that [`Reader::shown`] gives, by its key.
    #[allow(dead_code)]
    pub(crate) fn texts(&self) -> &BTreeMap<String, String> {
        &self.texts
    }

    /// The content of each activity the page has now, by its id.
    #[allow(dead_code)]
    pub(crate) fn activities(&self) -> BTreeMap<&str, &Value> {
        let activities = self.activities.iter();
        activities
            .map(|(id, (_, content))| (id.as_str(), content))
            .collect()
    }

    /// The page has this message or activity from before the stream.
    #[allow(dead_code)]
    pub(crate) fn has(&mut self, message: &Value) {
        if text(message, "role") == "activity" {
            self.place(message);
        } else {
            self.write_down(message);
        }
    }

    /// Reads one event off the wire. After an `Err` the stream is broken.
    pub(crate) fn read(&mut self, event: &Value) -> Result<(), String> {
        let issues = check(SCHEMA, EVENT, event);
        if !issues.is_empty() {
            return Err(format!("schema: {issues:?}"));
        }
        let kind = text(event, "type");
        match kind {
            "TEXT_MESSAGE_CHUNK" => self.chunk(event, "TEXT_MESSAGE", "messageId", "CONTENT"),
            "TOOL_CALL_CHUNK" => self.chunk(event, "TOOL_CALL", "toolCallId", "ARGS"),
            "RUN_STARTED" | "RUN_FINISHED" | "RUN_ERROR" | "MESSAGES_SNAPSHOT" => {
                for lane in self.lanes.keys().cloned().collect::<Vec<_>>() {
                    self.close_lane(&lane)?;
                }
                self.verify(event)
            }
            "RAW" | "ACTIVITY_SNAPSHOT" | "ACTIVITY_DELTA" => self.verify(event),
            _ => {
                self.close_lane(text(event, "subagentRunId"))?;
                if self.opener_lane_too {
                    let family = match kind {
                        "TEXT_MESSAGE_CONTENT" | "TEXT_MESSAGE_END" => "text/messageId",
                        "TOOL_CALL_ARGS" | "TOOL_CALL_END" => "call/toolCallId",
                        _ => "/",
                    };
                    let (family, id) = family.split_once('/').unwrap();
                    let start = self.open.get(&format!("{family}/{}", text(event, id)));
                    let lane = start.map(|start| text(start, "subagentRunId").to_owned());
                    if let Some(lane) = lane {
                        self.close_lane(&lane)?;
                    }
                }
                self.verify(event)
            }
        }
    }

    fn close_lane(&mut self, lane: &str) -> Result<(), String> {
        let Some(start) = self.lanes.remove(lane) else {
            return Ok(());
        };
        let (family, id) = match text(&start, "type") {
            "TEXT_MESSAGE_START" => ("TEXT_MESSAGE", "messageId"),
            _ => ("TOOL_CALL", "toolCallId"),
        };
        self.verify(&json!({"type": format!("{family}_END"), id: start[id]}))
    }

    fn chunk(
        &mut self,
        chunk: &Value,
        family: &str,
        id: &str,
        content: &str,
    ) -> Result<(), String> {
        let start_type = format!("{family}_START");
        let of_kind = |start: &Value| text(start, "type") == start_type;
        let tag = text(chunk, "subagentRunId");
        let lane = if chunk[id].is_string() {
            let same = |(_, start): &(&String, &Value)| of_kind(start) && start[id] == chunk[id];
            self.lanes.iter().find(same).map(|(lane, _)| lane.clone())
        } else if self.lanes.get(tag).is_some_and(of_kind) {
            Some(tag.to_owned())
        } else if tag.is_empty() {
            let mut streams = self.lanes.iter().filter(|(_, start)| of_kind(start));
            let sole = streams.next().map(|(lane, _)| lane.clone());
            if streams.next().is_some() {
                return Err("an ambiguous chunk".into());
            }
            sole
        } else {
            None
        };

        let lane = if let Some(lane) = lane {
            let start = &self.lanes[&lane];
            if !tag.is_empty() && tag != lane {
                return Err("a chunk with another owner".into());
            }
            for name in ["role", "name", "toolCallName", "parentMessageId"] {
                if chunk[name].is_string() && chunk[name] != start[name] {
                    return Err(format!("a chunk with another {name}"));
                }
            }
            lane
        } else {
            if !chunk[id].is_string() || family == "TOOL_CALL" && !chunk["toolCallName"].is_string()
            {
                return Err("a first chunk without what opening needs".into());
            }
            self.close_lane(tag)?;
            let mut start = chunk.clone();
            start["type"] = json!(start_type);
            start.as_object_mut().unwrap().remove("delta");
            if family == "TEXT_MESSAGE" && start["role"].is_null() {
                start["role"] = json!("assistant");
            }
            self.verify(&start)?;
            self.lanes.insert(tag.to_owned(), start);
            tag.to_owned()
        };
        if chunk["delta"].is_string() {
            let opened = self.lanes[&lane][id].clone();
            self.verify(&json!({"type": format!("{family}_{content}"), id: opened, "delta": chunk["delta"]}))?;
        }
        Ok(())
    }

    fn verify(&mut self, event: &Value) -> Result<(), String> {
        let kind = text(event, "type");
        match (self.phase, kind) {
            ("before", "RUN_STARTED" | "RUN_ERROR")
            | ("finished", "RUN_STARTED" | "RUN_ERROR")
            | ("failed", "RUN_STARTED") => {}
            ("running", "RUN_STARTED") => return Err("a nested run".into()),
            ("running", _) => {}
            (phase, _) => return Err(format!("{kind} while {phase}")),
        }
        let opened = |family: &str, id: &str| format!("{family}/{}", text(event, id));
        let step = format!(
            "step/{}/{}",
            text(event, "subagentRunId"),
            text(event, "stepName")
        );
        match kind {
            "RUN_STARTED" => {
                if event["protocolVersion"] != "1.0" {
                    return Err("no version".into());
                }
                self.phase = "running";
                self.ids = (event["threadId"].clone(), event["runId"].clone());
                self.open.clear();
                self.calls.clear();
                self.results.clear();
            }
            "RUN_ERROR" => self.phase = "failed",
            "RUN_FINISHED" => {
                if self.ids != (event["threadId"].clone(), event["runId"].clone()) {
                    return Err("another run's ids".into());
                }
                if let Some(left) = self.open.keys().next() {
                    return Err(format!("{left} is open"));
                }
                self.outcome(&event["outcome"])?;
                self.phase = "finished";
            }
            "STEP_STARTED" => self.start(step, event)?,
            "STEP_FINISHED" => self.end(&step, event)?,
            "TEXT_MESSAGE_START" => {
                let carried = |(key, call): &(&String, &Value)| {
                    key.starts_with("call/") && call["parentMessageId"] == event["messageId"]
                };
                let mut calls = self.seen.iter().filter(carried);
                if calls.any(|(_, call)| call["subagentRunId"] != event["subagentRunId"]) {
                    return Err("a message and its call have two owners".into());
                }
                self.start(opened("text", "messageId"), event)?;
            }
            "TEXT_MESSAGE_CONTENT" => self.continued(&opened("text", "messageId"), event)?,
            "TEXT_MESSAGE_END" => self.end(&opened("text", "messageId"), event)?,
            "TOOL_CALL_START" => {
                let id = text(event, "toolCallId").to_owned();
                if let Some(parent) = self.seen.get(&opened("text", "parentMessageId")) {
                    if parent["subagentRunId"] != event["subagentRunId"] {
                        return Err("a call and its message have two owners".into());
                    }
                }
                self.start(opened("call", "toolCallId"), event)?;
                if self.results.contains(&id) && self.is_page_call(&id) {
                    return Err("a page tool with a result".into());
                }
                if !self.calls.contains(&id) {
                    self.calls.push(id);
                }
            }
            "TOOL_CALL_ARGS" => self.continued(&opened("call", "toolCallId"), event)?,
            "TOOL_CALL_END" => self.end(&opened("call", "toolCallId"), event)?,
            "TOOL_CALL_RESULT" => {
                let id = text(event, "toolCallId").to_owned();
                if self.calls.contains(&id) && self.is_page_call(&id) {
                    return Err("a result for a page tool".into());
                }
                self.results.insert(id);
            }
            "STATE_SNAPSHOT" => self.state = event["snapshot"].clone(),
            "STATE_DELTA" => self.state = patched(&self.state, &event["delta"])?,
            "ACTIVITY_SNAPSHOT" => {
                let id = text(event, "messageId").to_owned();
                let owner = event["subagentRunId"].clone();
                match self.activities.get(&id) {
                    Some((known, _)) if event["replace"] == json!(false) => {
                        if *known != owner {
                            return Err("an activity with another owner".into());
                        }
                    }
                    _ => {
                        self.activities
                            .insert(id, (owner, event["content"].clone()));
                    }
                }
            }
            "ACTIVITY_DELTA" => {
                let known = self.activities.get_mut(text(event, "messageId"));
                let (owner, content) = known.ok_or("no such activity")?;
                if !event["subagentRunId"].is_null() && event["subagentRunId"] != *owner {
                    return Err("an activity with another owner".into());
                }
                let next = patched(content, &event["patch"])?;
                if !next.is_object() {
                    return Err("an activity that is no object".into());
                }
                *content = next;
            }
            "MESSAGES_SNAPSHOT" => self.snapshot(event["messages"].as_array().unwrap())?,
            "RAW" | "CUSTOM" => {}
            other => return Err(format!("{other} is not a producer event")),
        }
        Ok(())
    }

    fn is_page_call(&self, id: &str) -> bool {
        let name = text(&self.seen[&format!("call/{id}")], "toolCallName");
        self.page_tools.iter().any(|tool| tool == name)
    }

    fn outcome(&self, outcome: &Value) -> Result<(), String> {
        let unanswered = |id: &&String| !self.results.contains(*id);
        let pending: Vec<_> = self.calls.iter().filter(unanswered).collect();
        match text(outcome, "type") {
            "success" if !outcome["pendingToolCallIds"].is_null() => {
                if outcome["pendingToolCallIds"] != json!(pending) {
                    return Err("a wrong pending list".into());
                }
            }
            "interrupt" if pending.iter().any(|id| self.is_page_call(id)) => {
                return Err("interrupted with a page tool pending".into());
            }
            _ => {}
        }
        Ok(())
    }

    fn start(&mut self, key: String, event: &Value) -> Result<(), String> {
        if self.open.contains_key(&key) {
            return Err(format!("{key} opened twice"));
        }
        if let Some(first) = self.seen.get(&key).filter(|_| !key.starts_with("step/")) {
            let role = |event: &Value| event["role"].as_str().unwrap_or("assistant").to_owned();
            let same = |name: &str| first[name] == event[name];
            if role(first) != role(event)
                || !["name", "subagentRunId", "toolCallName", "parentMessageId"]
                    .iter()
                    .all(|name| same(name))
            {
                return Err(format!("{key} reopened as something else"));
            }
        }
        if !key.starts_with("step/") {
            self.texts.entry(key.clone()).or_default();
        }
        self.open.insert(key.clone(), event.clone());
        self.seen.insert(key, event.clone());
        Ok(())
    }

    fn continued(&mut self, key: &str, event: &Value) -> Result<(), String> {
        let start = self.open.get(key).ok_or(format!("{key} is not open"))?;
        if !event["subagentRunId"].is_null() && event["subagentRunId"] != start["subagentRunId"] {
            return Err(format!("{key} has another owner"));
        }
        if let Some(shown) = self.texts.get_mut(key) {
            shown.push_str(text(event, "delta"));
        }
        Ok(())
    }

    fn end(&mut self, key: &str, event: &Value) -> Result<(), String> {
        self.continued(key, event)?;
        self.open.remove(key);
        Ok(())
    }

    fn snapshot(&mut self, messages: &[Value]) -> Result<(), String> {
        if messages.iter().any(|message| message["role"] == "activity") {
            self.activities.clear();
        }
        self.texts.clear();
        // Of two with one id a page keeps the last, in the place of the first.
        let mut once: Vec<&Value> = Vec::new();
        for message in messages {
            match once.iter_mut().find(|known| known["id"] == message["id"]) {
                Some(known) => *known = message,
                None => once.push(message),
            }
        }
        for message in once {
            if message["role"] != "activity" {
                self.write_down(message);
            }
        }
        for message in messages {
            let id = text(message, "id").to_owned();
            let role = text(message, "role");
            if role == "activity" {
                self.place(message);
                continue;
            }
            self.activities.remove(&id);
            let call = text(message, "toolCallId").to_owned();
            if role == "tool" && self.calls.contains(&call) && self.is_page_call(&call) {
                return Err("a made-up answer to a page tool".into());
            }
            let key = format!("text/{id}");
            if role != "tool" && role != "reasoning" && !self.open.contains_key(&key) {
                self.seen.insert(key, message.clone());
            }
            for call in message["toolCalls"].as_array().into_iter().flatten() {
                let start = json!({
                    "toolCallName": call["function"]["name"],
                    "parentMessageId": id,
                    "subagentRunId": message["subagentRunId"],
                });
                self.seen
                    .entry(format!("call/{}", text(call, "id")))
                    .or_insert(start);
            }
        }
        Ok(())
    }

    fn place(&mut self, activity: &Value) {
        let owner = activity["subagentRunId"].clone();
        let content = activity["content"].clone();
        let id = text(activity, "id").to_owned();
        self.activities.insert(id, (owner, content));
    }

    /// No conversation keeps a result without a call before it.
    fn write_down(&mut self, message: &Value) {
        let call = format!("call/{}", text(message, "toolCallId"));
        if message["role"] == "tool" && !self.texts.contains_key(&call) {
            return;
        }
        self.texts.extend(texts_of(message));
    }
}

/// The texts of a message, by the keys of [`Reader::shown`].
pub(crate) fn texts_of(message: &Value) -> Vec<(String, String)> {
    let own = format!("text/{}", text(message, "id"));
    let mut texts = vec![(own, text(message, "content").to_owned())];
    for call in message["toolCalls"].as_array().into_iter().flatten() {
        let arguments = text(&call["function"], "arguments").to_owned();
        texts.push((format!("call/{}", text(call, "id")), arguments));
    }
    texts
}

/// What RFC 6902 makes of a document, written from its text: the plainest way, on a copy. No path may go
/// through a prototype key (docs/design/agent-ui/SECURITY.md, AS-18).
pub(crate) fn patched(document: &Value, patch: &Value) -> Result<Value, String> {
    let mut next = document.clone();
    for operation in patch.as_array().unwrap() {
        let (path, from) = (text(operation, "path"), text(operation, "from"));
        let mut names = path.split('/').chain(from.split('/'));
        if names.any(|name| ["__proto__", "constructor", "prototype"].contains(&name)) {
            return Err("a prototype key".into());
        }
        let there = |document: &Value, path: &str| {
            let is_index = |name: &str| name == "0" || !name.starts_with(['0', '+']);
            let (parent, name) = path.rsplit_once('/').unwrap_or_default();
            let in_list = document.pointer(parent).is_some_and(Value::is_array);
            let found = document
                .pointer(path)
                .filter(|_| !in_list || is_index(name));
            found.cloned().ok_or_else(|| format!("nothing at {path}"))
        };
        match text(operation, "op") {
            "add" => add(&mut next, path, operation["value"].clone())?,
            "remove" => remove(&mut next, path)?,
            "replace" if path.is_empty() => next = operation["value"].clone(),
            "replace" => {
                there(&next, path)?;
                *next.pointer_mut(path).unwrap() = operation["value"].clone();
            }
            "move" => {
                let value = there(&next, from)?;
                if path.starts_with(&format!("{from}/")) {
                    return Err("a value moves into itself".into());
                }
                if path != from {
                    remove(&mut next, from)?;
                    add(&mut next, path, value)?;
                }
            }
            "copy" => {
                let value = there(&next, from)?;
                add(&mut next, path, value)?;
            }
            "test" if equal(&there(&next, path)?, &operation["value"]) => {}
            op => return Err(format!("{op} does not apply")),
        }
    }
    Ok(next)
}

fn add(document: &mut Value, path: &str, value: Value) -> Result<(), String> {
    let Some((parent, name)) = path.rsplit_once('/') else {
        *document = value;
        return Ok(());
    };
    match document.pointer_mut(parent) {
        Some(Value::Object(object)) => {
            object.insert(name.replace("~1", "/").replace("~0", "~"), value);
        }
        Some(Value::Array(list)) if name == "-" => list.push(value),
        Some(Value::Array(list)) => {
            let at = name
                .parse()
                .ok()
                .filter(|at: &usize| at.to_string() == name);
            let at = at.filter(|at| *at <= list.len()).ok_or("no such place")?;
            list.insert(at, value);
        }
        _ => return Err("no such parent".into()),
    }
    Ok(())
}

fn remove(document: &mut Value, path: &str) -> Result<(), String> {
    let (parent, name) = path.rsplit_once('/').ok_or("the whole cannot go")?;
    match document.pointer_mut(parent) {
        Some(Value::Object(object)) => object
            .remove(&name.replace("~1", "/").replace("~0", "~"))
            .map(drop),
        Some(Value::Array(list)) => {
            let at = name
                .parse()
                .ok()
                .filter(|at: &usize| at.to_string() == name);
            at.filter(|at| *at < list.len())
                .map(|at| drop(list.remove(at)))
        }
        _ => None,
    }
    .ok_or_else(|| format!("nothing at {path}"))
}

/// Numbers are equal by value.
fn equal(one: &Value, other: &Value) -> bool {
    match (one, other) {
        (Value::Number(one), Value::Number(other)) => {
            one == other || one.as_f64() == other.as_f64()
        }
        (Value::Array(one), Value::Array(other)) => {
            one.len() == other.len() && one.iter().zip(other).all(|(one, other)| equal(one, other))
        }
        (Value::Object(one), Value::Object(other)) => {
            let same = |(name, value)| other.get(name).is_some_and(|other| equal(value, other));
            one.len() == other.len() && one.iter().all(same)
        }
        _ => one == other,
    }
}
