//! A page with surfaces for the tests of a handler, without a browser or a model.
//!
//! [`SurfacePage`] is the [`TestPage`] of `forma-ag-ui` with the page's half of the bridge: it draws nothing, but it
//! holds the surfaces that arrive, types into them, presses what is on them, and says with each request what a page
//! says. A message that a page would refuse fails the test and names the problem.

use std::collections::BTreeMap;
use std::ops::Deref;
use std::sync::Arc;
use std::time::SystemTime;

use forma_ag_ui::testing::{Refused, TestPage};
use forma_ag_ui::types::{
    ActivityMessage, ActivitySnapshotEvent, Event, JsonPatchOperation, Message, RunAgentInput,
};
use forma_ag_ui::{rfc3339, types::RunFinishedOutcome};
use serde_json::{json, Map, Value};

use crate::agui::{ACTION, ACTIVITY, FORMA, LEFT_BEHIND, OPERATIONS, RESTATED, VERSION};
use crate::capabilities::RENDERER_CAPABILITIES;
use crate::eval::{evaluate_checks, try_resolve_dynamic, Budget, Evaluation, Resolved};
use crate::{Catalog, Problem, Scope, SurfaceState, ValidationConfig, Validator};

/// A page that shows the surfaces of an agent, with these catalogs.
///
/// Everything of a [`TestPage`] is there too: what the person said, the questions, the state.
///
/// ```
/// # use std::sync::Arc;
/// # use forma_a2ui::{testing::SurfacePage, Catalog};
/// # use forma_ag_ui::testing::TestPage;
/// # async fn test(router: axum::Router, catalog: Arc<Catalog>) {
/// let page = TestPage::new(router, "/agent").header("cookie", "visitor=ada");
/// let mut page = SurfacePage::new(page, vec![catalog]);
/// page.run(page.saying("milk")).await.unwrap();
/// page.write("shopping", "/draft", "bread");
/// page.run(page.pressing("shopping", "add")).await.unwrap();
/// assert_eq!(page.surface("shopping").data()["items"][1]["name"], "bread");
/// # }
/// ```
#[derive(Debug)]
pub struct SurfacePage {
    page: TestPage,
    catalogs: Vec<Arc<Catalog>>,
    shown: Validator,
    /// The surfaces of each activity.
    owned: BTreeMap<String, Vec<String>>,
    /// The messages of each activity, as far as they arrived.
    drawn: BTreeMap<String, Vec<Value>>,
    /// The surface that was painted or used last, while the page knows that it is what the server has.
    sure: Option<String>,
    /// The code with which the last run said that something was not done.
    refused: Option<String>,
    /// The code with which the last run ended in an error.
    failed: Option<String>,
}

/// The name of the custom event with which a conversation says that something was not done: `conversation::REFUSED`.
const REFUSED: &str = "forma.conversation.refused";

impl Deref for SurfacePage {
    type Target = TestPage;

    fn deref(&self) -> &TestPage {
        &self.page
    }
}

impl SurfacePage {
    /// A page that can draw these catalogs, the preferred one first.
    #[must_use]
    pub fn new(page: TestPage, catalogs: Vec<Arc<Catalog>>) -> Self {
        Self {
            page,
            shown: empty(&catalogs),
            catalogs,
            owned: BTreeMap::new(),
            drawn: BTreeMap::new(),
            sure: None,
            refused: None,
            failed: None,
        }
    }

    /// Does what the script of a page does when it opens: it asks for its thread, with what the thread has of words,
    /// questions and surfaces, and then for the screen as it is now. While a question of the agent is open nothing is
    /// painted, as on a page: the answer brings the screen. Gives the events of both requests.
    ///
    /// No request makes a thread. Make it first, as the handler of the page does: `Conversations::open`.
    ///
    /// # Errors
    ///
    /// As [`run`](Self::run): the first refusal. A page of another release than the server is refused here.
    ///
    /// # Panics
    ///
    /// As [`run`](Self::run).
    pub async fn open(&mut self) -> Result<Vec<Event>, Refused> {
        let mut events = self.reload().await?;
        if self.questions().is_empty() {
            let mut paint = self.request();
            paint.forwarded_props = Some(json!({ FORMA: { "paint": { "version": VERSION } } }));
            events.extend(self.run(paint).await?);
        }
        Ok(events)
    }

    /// The code with which the last run told the person that something was not done, in a run that came to its end all
    /// the same: `PRESS_REFUSED` for a button that the server does not offer any more, or the code that your agent
    /// gave to `Turn::refuse`. `None` when the run refused nothing. A request that started no run is the error of
    /// [`run`](Self::run), with its status and its code.
    #[must_use]
    pub fn refused(&self) -> Option<&str> {
        self.refused.as_deref()
    }

    /// The code with which the last run ended in an error, such as `REPLY_FAILED` when `reply` gave an error, and
    /// `None` when it came to its end. Such a run is no error of [`run`](Self::run): it started, and the page has
    /// what it sent until then. An error that names no code gives an empty one. The reason is what `failed` of your
    /// conversation is told, so print it there, and the output of the test has it.
    #[must_use]
    pub fn failed(&self) -> Option<&str> {
        self.failed.as_deref()
    }

    /// Sends a request with what the page says about its surfaces, and shows what comes back.
    ///
    /// # Errors
    ///
    /// As [`TestPage::run`].
    ///
    /// # Panics
    ///
    /// As [`TestPage::run`]. Also when a page would refuse a message, and when a surface is not whole after a run that
    /// finished.
    pub async fn run(&mut self, mut input: RunAgentInput) -> Result<Vec<Event>, Refused> {
        self.speak(&mut input);
        self.sure = None;
        self.refused = None;
        self.failed = None;
        let events = self.page.run(input).await?;
        self.show(&events);
        Ok(events)
    }

    /// Loads the page again, as [`TestPage::reload`] does: the surfaces come back from the thread. The request names
    /// the catalogs of the page, as every request of a page does. [`open`](Self::open) asks for the screen too.
    ///
    /// # Errors
    ///
    /// As [`run`](Self::run).
    ///
    /// # Panics
    ///
    /// As [`run`](Self::run).
    pub async fn reload(&mut self) -> Result<Vec<Event>, Refused> {
        self.shown = empty(&self.catalogs);
        self.owned.clear();
        self.drawn.clear();
        let input = self.page.reloading();
        self.run(input).await
    }

    /// A surface on the page: its components, and its data with what the person typed.
    ///
    /// # Panics
    ///
    /// When there is no such surface. The message names those that are there.
    #[must_use]
    pub fn surface(&self, id: &str) -> &SurfaceState {
        let shown = || self.surface_ids().collect::<Vec<_>>();
        let surface = self.shown.surface(id);
        surface.unwrap_or_else(|| panic!("there is no surface {id:?}. The page has {:?}", shown()))
    }

    /// The surfaces on the page.
    pub fn surface_ids(&self) -> impl Iterator<Item = &str> {
        self.shown.surface_ids()
    }

    /// Changes the data at `path`, as a field does that is bound to it when the person types or chooses. It goes to the
    /// server with an action, and with each request if the surface was made to send its data.
    ///
    /// It does not look for the field: a path that none is bound to is written too. Whether a field writes where the
    /// action reads is for a test of the page, with `@getforma/a2ui/testing`.
    ///
    /// # Panics
    ///
    /// When there is no such surface, or the data has no such place.
    pub fn write(&mut self, surface_id: &str, path: &str, value: impl Into<Value>) {
        let _is_there = self.surface(surface_id);
        let message = message(
            "updateDataModel",
            &json!({"surfaceId": surface_id, "path": path, "value": value.into()}),
        );
        if let Err(problems) = self.shown.check(&message) {
            panic!("the person cannot write to {path:?}{}", list(&problems));
        }
    }

    /// The request of a press on a component that has one action, such as a Button.
    ///
    /// # Panics
    ///
    /// As [`raising`](Self::raising), and when the component has no action or more than one.
    #[must_use]
    pub fn pressing(&self, surface_id: &str, component_id: &str) -> RunAgentInput {
        let component = self.component(surface_id, component_id);
        let members = component.as_object().into_iter().flatten();
        let actions = members.filter(|(_, value)| value.get("event").is_some());
        let actions: Vec<_> = actions.map(|(name, _)| name.as_str()).collect();
        let [action] = actions[..] else {
            panic!("{component_id:?} has the actions {actions:?}. Raise one with `raising`");
        };
        self.raising(surface_id, component_id, action, "/")
    }

    /// The request of one action of a component, by the name of its setting. `row` is where the component stands in the
    /// data: `/`, or in a template the path of the row, such as `/items/0`.
    ///
    /// # Panics
    ///
    /// When a person could not raise it: there is no such component or action, a check rule stands against it, its
    /// `userMessage` is no text, or a part of its context cannot be worked out here because only the page has the
    /// function.
    #[must_use]
    pub fn raising(
        &self,
        surface_id: &str,
        component_id: &str,
        action: &str,
        row: &str,
    ) -> RunAgentInput {
        let surface = self.surface(surface_id);
        let component = self.component(surface_id, component_id);
        let data = surface.data();
        assert!(
            row == "/" || data.pointer(row).is_some(),
            "there is no row at {row:?} in the data of {surface_id:?}"
        );
        let budget = Budget::new();
        let evaluation = Evaluation {
            data: &data,
            catalogs: Scope::new(&self.catalogs, surface.catalog_id()),
            path: row,
            index: row.rsplit('/').next().and_then(|index| index.parse().ok()),
            budget: &budget,
        };
        let checks = evaluate_checks(&component["@checks"], &evaluation);
        assert!(
            checks.is_valid,
            "a person cannot use {component_id:?}: {:?}",
            checks.validation_results
        );
        let event = component[action]["event"].as_object();
        let event = event.unwrap_or_else(|| panic!("{component_id:?} has no event in {action:?}"));
        let resolve = |name: &str, value| match try_resolve_dynamic(value, &evaluation) {
            // As `resolveAction` of the browser's engine: what stands for nothing is left out, and `null` is a value.
            Ok(Resolved::Nothing) => None,
            Ok(value) => Some(value.to_json()),
            Err(why) => panic!("{name:?} of the action of {component_id:?} is not known: {why}"),
        };
        let context = event.get("context").and_then(Value::as_object);
        let context = context.into_iter().flatten();
        let context: Map<String, Value> = context
            .filter_map(|(name, value)| Some((name.clone(), resolve(name, value)?)))
            .collect();
        let mut action = json!({
            "name": event["name"], "surfaceId": surface_id, "sourceComponentId": component_id,
            "timestamp": rfc3339(SystemTime::now()), "context": context,
        });
        let words = event.get("userMessage");
        match words.and_then(|words| resolve("userMessage", words)) {
            None | Some(Value::Null) => {}
            Some(Value::String(words)) if words.is_empty() => {}
            Some(words @ Value::String(_)) => action["userMessage"] = words,
            Some(other) => panic!("the userMessage of {component_id:?} is no text: {other}"),
        }
        if let Some(named) = component.get("@catalogId").and_then(Value::as_str) {
            if Some(named) != surface.catalog_id() {
                action["catalogId"] = json!(named);
            }
        }
        let mut input = self.page.request();
        // Beside what the page says of itself already, such as the run that it has.
        let mut props = input.forwarded_props.take().unwrap_or_else(|| json!({}));
        props[ACTION] = json!({"userAction": action});
        input.forwarded_props = Some(props);
        input
    }

    fn component(&self, surface_id: &str, id: &str) -> &Value {
        let surface = self.surface(surface_id);
        surface.component(id).unwrap_or_else(|| {
            let ids: Vec<_> = surface.component_ids().collect();
            panic!("there is no component {id:?} on {surface_id:?}. It has {ids:?}")
        })
    }

    /// What a page adds to a request: `docs/design/agent-ui/BRIDGE.md`, 3.3 and 4.
    fn speak(&self, input: &mut RunAgentInput) {
        let ids: Vec<_> = self.catalogs.iter().map(|catalog| catalog.id()).collect();
        let mut a2ui = json!({
            "version": VERSION,
            RENDERER_CAPABILITIES: {"1.0": {"supportedCatalogIds": ids}},
        });
        let sent = self.surface_ids().filter_map(|id| {
            let surface = self.shown.surface(id)?;
            let data = surface.sends_data_model().then(|| surface.data())?;
            Some((id.to_owned(), data))
        });
        let sent: Map<String, Value> = sent.collect();
        if !sent.is_empty() {
            a2ui["a2uiRendererDataModel"] = json!({"version": "1.0", "surfaces": sent});
        }
        let mut forma = Map::from_iter([("a2ui".to_owned(), a2ui)]);
        let mut props = input.forwarded_props.take().unwrap_or_else(|| json!({}));
        let used = props.pointer("/a2uiAction/userAction/surfaceId");
        let used = used.and_then(Value::as_str).map(str::to_owned);
        if let Some(sure) = &self.sure {
            let id = used.unwrap_or_else(|| sure.clone());
            let surface = json!({"version": VERSION, "surfaceId": id});
            forma.insert("surface".to_owned(), surface);
        }
        // What the test says itself counts.
        if let Some(given) = props.get(FORMA).and_then(Value::as_object) {
            forma.extend(given.clone());
        }
        props[FORMA] = Value::Object(forma);
        input.forwarded_props = Some(props);
    }

    fn show(&mut self, events: &[Event]) {
        let mut painted = None;
        for event in events {
            match event {
                Event::Custom(event) if event.name == REFUSED => {
                    self.refused = event.value["code"].as_str().map(str::to_owned);
                }
                Event::RunError(event) => {
                    self.failed = Some(event.code.clone().unwrap_or_default())
                }
                Event::ActivitySnapshot(event) if event.activity_type == ACTIVITY => {
                    let messages = event.content.get(OPERATIONS).and_then(Value::as_array);
                    if let Some(messages) = messages {
                        // What a person typed into a surface that nobody has touched stays (2.3).
                        let has_it = self.drawn.get(&event.message_id) == Some(messages);
                        if !(has_it && is_restated(event)) {
                            self.paint(&event.message_id, &event.content);
                        }
                        painted = Some(event.message_id.clone());
                    }
                }
                Event::ActivityDelta(event) if event.activity_type == ACTIVITY => {
                    for operation in &event.patch {
                        let JsonPatchOperation::Add(add) = operation else {
                            panic!("a page reads only messages that are added: {operation:?}");
                        };
                        self.apply(&event.message_id, &add.value);
                    }
                    painted = Some(event.message_id.clone());
                }
                Event::MessagesSnapshot(event) => {
                    let surfaces: Vec<&ActivityMessage> = event
                        .messages
                        .iter()
                        .filter_map(|message| match message {
                            Message::Activity(it) if it.activity_type == ACTIVITY => Some(it),
                            _ => None,
                        })
                        .collect();
                    // One that carries an activity names them all.
                    if surfaces.is_empty() {
                        continue;
                    }
                    self.shown = empty(&self.catalogs);
                    self.owned.clear();
                    self.drawn.clear();
                    for activity in surfaces {
                        self.paint(&activity.id, &activity.content);
                        painted = Some(activity.id.clone());
                    }
                }
                _ => {}
            }
        }
        let is_finished = matches!(events.last(), Some(Event::RunFinished(end))
            if !matches!(end.outcome, Some(RunFinishedOutcome::Cancelled(_))));
        if !is_finished {
            return;
        }
        let ids: Vec<String> = self.surface_ids().map(str::to_owned).collect();
        for id in &ids {
            if let Err(problems) = self.shown.complete(id) {
                panic!("the surface {id:?} is not whole{}", list(&problems));
            }
        }
        let last = painted.and_then(|activity| self.owned.get(&activity)?.last().cloned());
        self.sure = last.or_else(|| ids.last().cloned());
    }

    /// A full paint takes the place of what the activity had.
    fn paint(&mut self, activity: &str, content: &BTreeMap<String, Value>) {
        let messages = content.get(OPERATIONS).and_then(Value::as_array);
        let messages = messages.map_or(&[][..], Vec::as_slice);
        let mut old = self.owned.remove(activity).unwrap_or_default();
        self.drawn.remove(activity);
        let created = messages
            .iter()
            .filter_map(|message| surface_of(message, "createSurface"));
        old.extend(created);
        for id in old {
            if self.shown.surface(&id).is_some() {
                let gone = message("deleteSurface", &json!({"surfaceId": id}));
                self.shown
                    .check(&gone)
                    .expect("a surface that is there can go");
            }
        }
        for message in messages {
            self.apply(activity, message);
        }
        if content.get(LEFT_BEHIND) == Some(&Value::Bool(true)) {
            for id in self.owned.get(activity).into_iter().flatten() {
                // What is not reached now is no mistake. The end of the run still finds what did not come.
                let _ = self.shown.complete(id);
            }
        }
    }

    fn apply(&mut self, activity: &str, message: &Value) {
        if let Err(problems) = self.shown.check(message) {
            panic!(
                "a page refuses a message of {activity:?}{}\n{message}",
                list(&problems)
            );
        }
        let drawn = self.drawn.entry(activity.to_owned()).or_default();
        drawn.push(message.clone());
        let owned = self.owned.entry(activity.to_owned()).or_default();
        owned.extend(surface_of(message, "createSurface"));
        if let Some(gone) = surface_of(message, "deleteSurface") {
            owned.retain(|id| *id != gone);
        }
    }
}

fn empty(catalogs: &[Arc<Catalog>]) -> Validator {
    Validator::new(catalogs.to_vec(), ValidationConfig::forma())
}

/// Whether a full paint only says again what the thread has.
fn is_restated(event: &ActivitySnapshotEvent) -> bool {
    let forma = event.metadata.as_ref().and_then(|it| it.get(FORMA));
    let version = forma.and_then(|forma| forma.get(RESTATED)?.get("version")?.as_u64());
    version == Some(VERSION)
}

fn message(kind: &str, body: &Value) -> Value {
    json!({"version": "1.0", kind: body})
}

fn surface_of(message: &Value, kind: &str) -> Option<String> {
    message
        .get(kind)?
        .get("surfaceId")?
        .as_str()
        .map(str::to_owned)
}

fn list(problems: &[Problem]) -> String {
    let line = |problem: &Problem| {
        let component = problem.component_id.as_deref().unwrap_or("none");
        format!("\n  {problem} At {:?}, component {component}", problem.path)
    };
    problems.iter().map(line).collect()
}
