//! A page with surfaces for the tests of a handler, without a browser or a model.
//!
//! [`SurfacePage`] is the [`TestPage`] of `forma-ag-ui` with the page's half of the bridge: it draws nothing, but it
//! holds the surfaces that arrive, types into them, presses what is on them, and says with each request what a page
//! says. A message that a page would refuse fails the test and names the problem.
//!
//! What it does with a full paint and with a conversation that is said again is the rule of the page's bridge,
//! `follow`, `draw`, `paint`, `heirsIn` and `inherit` in `packages/a2ui/src/bridge/index.ts` (`docs/design/agent-ui/BRIDGE.md`,
//! 2.3 to 2.5): a surface whose activity says what it said before is left alone, with what a person typed into it, one
//! whose activity says something else is made anew, and one whose activity is gone goes. The two are held to one case,
//! `packages/a2ui/tests/fixtures/second-tab.json`: by `tests/testing.rs` here, and in a browser by
//! `packages/a2ui/e2e/second-tab.spec.ts`.

use std::collections::{BTreeMap, BTreeSet};
use std::ops::Deref;
use std::sync::Arc;
use std::time::SystemTime;

use forma_ag_ui::testing::{Refused, TestPage};
use forma_ag_ui::types::{
    ActivityMessage, ActivitySnapshotEvent, Event, JsonPatchOperation, Message, RunAgentInput,
};
use forma_ag_ui::{rfc3339, types::RunFinishedOutcome};
use serde_json::{json, Map, Value};

use crate::agui::{
    ACTION, ACTIVITY, FORMA, LEFT_BEHIND, MAX_OTHERS, MAX_OTHERS_BYTES, OPERATIONS, RESTATED,
    VERSION,
};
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
    /// The surfaces that each activity drew last, and so has: a surface is its last activity's.
    owned: BTreeMap<String, Vec<String>>,
    /// The surface activities as the conversation of the page holds them, in its order, each with its content.
    held: Vec<(String, Content)>,
    /// The surfaces that had a full paint, and no run since that broke off. The one that was painted last is at the end.
    sure: Vec<String>,
    /// The code with which the last run said that something was not done.
    refused: Option<String>,
    /// The code with which the last run ended in an error.
    failed: Option<String>,
}

/// The content of an activity.
type Content = BTreeMap<String, Value>;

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
            held: Vec::new(),
            sure: Vec::new(),
            refused: None,
            failed: None,
        }
    }

    /// Does what the script of a page does when it opens: it asks for its thread, with what the thread has of words,
    /// questions and surfaces, and then for the screen as it is now. While a question of the agent is open nothing is
    /// painted, as on a page: the answer brings the screen. Gives the events of both requests.
    ///
    /// Where another run changed the thread between the two (`THREAD_CHANGED`), it begins again with the thread, as a
    /// page does, and gives up the fifth time. A page waits in between, and this does not. The events are those of the
    /// last time.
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
        let mut changes = 0;
        loop {
            let mut events = self.reload().await?;
            if !self.questions().is_empty() {
                return Ok(events);
            }
            let mut paint = self.request();
            paint.forwarded_props = Some(json!({ FORMA: { "paint": { "version": VERSION } } }));
            match self.run(paint).await {
                Ok(painted) => {
                    events.extend(painted);
                    return Ok(events);
                }
                Err(refused) if refused.code == "THREAD_CHANGED" && changes < 4 => changes += 1,
                Err(refused) => return Err(refused),
            }
        }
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
        // A request that is refused leaves nothing sure.
        let sure = std::mem::take(&mut self.sure);
        self.refused = None;
        self.failed = None;
        let events = self.page.run(input).await?;
        self.sure = sure;
        self.show(&events);
        Ok(events)
    }

    /// Loads the page again, as [`TestPage::reload`] does: the surfaces come back from the thread. The request names
    /// the catalogs of the page, as every request of a page does. [`open`](Self::open) asks for the screen too.
    ///
    /// A page that is loaded is a new page, so nothing that a person typed is on it. A page that stays open and is
    /// sent its thread, as a second tab is at the head of its next run, keeps what was typed into every surface that
    /// the thread still has as the page has it: send `self.reloading()` with [`run`](Self::run) for that.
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
        self.held.clear();
        self.sure.clear();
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
        // The one that the person used, and then the others, the last one that was painted first.
        let used = used.filter(|id| self.sure.contains(id));
        let others = self
            .sure
            .iter()
            .rev()
            .filter(|id| used.as_ref() != Some(id));
        let mut names = used.iter().chain(others);
        if let Some(id) = names.next() {
            let mut surface = json!({"version": VERSION, "surfaceId": id});
            // As a page counts them: none is less than a sixteenth of the room, so there are 16 at the most.
            let mut room = MAX_OTHERS_BYTES;
            let others: Vec<&String> = names
                .map_while(|id| {
                    room = room.checked_sub(id.len().max(MAX_OTHERS_BYTES / MAX_OTHERS))?;
                    Some(id)
                })
                .collect();
            if !others.is_empty() {
                surface["others"] = json!(others);
            }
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
        for event in events {
            match event {
                Event::Custom(event) if event.name == REFUSED => {
                    self.refused = event.value["code"].as_str().map(str::to_owned);
                }
                Event::RunError(event) => {
                    self.failed = Some(event.code.clone().unwrap_or_default())
                }
                Event::ActivitySnapshot(event) => {
                    let id = &event.message_id;
                    let before = self.content(id);
                    // A snapshot that says not to replace changes nothing of an activity that is there.
                    if before.is_some() && event.replace == Some(false) {
                        continue;
                    }
                    if event.activity_type != ACTIVITY {
                        // An activity that is no surface any more takes its surfaces with it.
                        if before.is_some() {
                            self.drop_activity(id);
                        }
                        continue;
                    }
                    let messages = event.content.get(OPERATIONS);
                    let says_the_same = messages.is_some()
                        && before.and_then(|before| before.get(OPERATIONS)) == messages;
                    let is_same = says_the_same && is_restated(event);
                    self.hold(id, event.content.clone());
                    // A content without messages, such as a status, takes the place of the surface too.
                    self.draw(id, &event.content, &BTreeMap::new(), is_same);
                }
                Event::ActivityDelta(event) if event.activity_type == ACTIVITY => {
                    let added = event.patch.iter().map(|operation| match operation {
                        JsonPatchOperation::Add(add) => add.value.clone(),
                        _ => panic!("a page reads only messages that are added: {operation:?}"),
                    });
                    let added: Vec<Value> = added.collect();
                    self.append(&event.message_id, &added);
                }
                Event::MessagesSnapshot(event) => {
                    let activities = event.messages.iter().filter_map(|message| match message {
                        Message::Activity(it) => Some(it),
                        _ => None,
                    });
                    let activities: Vec<&ActivityMessage> = activities.collect();
                    // One that carries an activity names them all. One that carries none says nothing of them.
                    if activities.is_empty() {
                        continue;
                    }
                    let surfaces = activities.iter().filter(|it| it.activity_type == ACTIVITY);
                    let said: Vec<&ActivityMessage> = surfaces.copied().collect();
                    self.follow(&said);
                }
                _ => {}
            }
        }
        let is_finished = matches!(events.last(), Some(Event::RunFinished(end))
            if !matches!(end.outcome, Some(RunFinishedOutcome::Cancelled(_))));
        if !is_finished {
            self.sure.clear();
            return;
        }
        let ids: Vec<String> = self.surface_ids().map(str::to_owned).collect();
        for id in &ids {
            if let Err(problems) = self.shown.complete(id) {
                panic!("the surface {id:?} is not whole{}", list(&problems));
            }
        }
    }

    /// Brings the page to a conversation that was said again, as `follow` of the bridge does for a
    /// `MESSAGES_SNAPSHOT`: an activity that is gone takes its surfaces with it, one that is new or says something
    /// else is drawn from its start, and one that says what it said is left alone, with what a person typed.
    fn follow(&mut self, said: &[&ActivityMessage]) {
        // The conversation of a page keeps the place of a message that it has, and a new one goes to the end.
        let content_of = |id: &str| said.iter().find(|it| it.id == id).map(|it| &it.content);
        let kept = self
            .held
            .iter()
            .filter_map(|(id, _)| Some((id, content_of(id)?)));
        let mut live: Vec<(String, Content)> = kept
            .map(|(id, content)| (id.clone(), content.clone()))
            .collect();
        for activity in said {
            if !live.iter().any(|(id, _)| *id == activity.id) {
                live.push((activity.id.clone(), activity.content.clone()));
            }
        }
        let heirs = self.heirs(&live);
        // First what goes: in this order there is room for as many new surfaces as were dropped.
        let gone = self.held.iter().map(|(id, _)| id.clone());
        let gone: Vec<String> = gone.filter(|id| content_of(id).is_none()).collect();
        for id in &gone {
            self.drop_activity(id);
        }
        for (id, content) in &live {
            let before = self.content(id).cloned();
            self.hold(id, content.clone());
            match before {
                Some(before) if before == *content => self.inherit(id, content, &heirs),
                _ => self.draw(id, content, &heirs, false),
            }
        }
    }

    /// 2.5: for each surface that a conversation draws otherwise than before, the last activity that makes it.
    fn heirs(&self, live: &[(String, Content)]) -> BTreeMap<String, String> {
        let was = |id: &str| self.content(id);
        let is = |id: &str| live.iter().find(|(held, _)| held == id).map(|(_, it)| it);
        let ids = self.held.iter().chain(live).map(|(id, _)| id.as_str());
        let mut changed = BTreeSet::new();
        for id in ids.filter(|id| was(id) != is(id)) {
            for content in [was(id), is(id)].into_iter().flatten() {
                changed.extend(created_by(messages_of(content)));
            }
        }
        let mut heirs = BTreeMap::new();
        for (id, content) in live {
            let made = created_by(messages_of(content)).into_iter();
            heirs.extend(
                made.filter(|it| changed.contains(it))
                    .map(|it| (it, id.clone())),
            );
        }
        heirs
    }

    /// The content of a surface activity that the page holds.
    fn content(&self, activity: &str) -> Option<&Content> {
        let held = self.held.iter().find(|(id, _)| id == activity);
        held.map(|(_, content)| content)
    }

    fn hold(&mut self, activity: &str, content: Content) {
        match self.held.iter_mut().find(|(id, _)| id == activity) {
            Some((_, held)) => *held = content,
            None => self.held.push((activity.to_owned(), content)),
        }
    }

    /// The activity that drew this surface last.
    fn owner(&self, surface_id: &str) -> Option<&str> {
        let has =
            |(_, surfaces): &(&String, &Vec<String>)| surfaces.iter().any(|id| id == surface_id);
        self.owned
            .iter()
            .find(has)
            .map(|(activity, _)| activity.as_str())
    }

    /// Draws an activity from its start, but for the surfaces that a later activity of the conversation makes too.
    ///
    /// `is_same`: the page has drawn these very messages for this activity, and the agent has touched nothing since.
    /// So each surface that is still there, and still the activity's, stays as it is, with what a person typed (2.3).
    /// One that is gone, or that another activity drew since, is made anew beside them.
    fn draw(
        &mut self,
        activity: &str,
        content: &Content,
        heirs: &BTreeMap<String, String>,
        is_same: bool,
    ) {
        let messages = messages_of(content);
        let created = created_by(messages);
        let is_its = |message: &&Value| {
            let surface = target_of(message).unwrap_or_default();
            if is_same && self.owner(surface) == Some(activity) {
                return false;
            }
            !created.contains(surface) || heirs.get(surface).is_none_or(|heir| heir == activity)
        };
        let messages: Vec<&Value> = messages.iter().filter(is_its).collect();
        self.paint(activity, &messages, !is_same);
        // One that stays as it is was painted too.
        self.count_painted(activity, messages_of(content));
        if content.get(LEFT_BEHIND) == Some(&Value::Bool(true)) {
            for id in self.owned.get(activity).into_iter().flatten() {
                // What is not reached now is no mistake. The end of the run still finds what did not come.
                let _ = self.shown.complete(id);
            }
        }
    }

    /// An activity that stayed as it was gets the surfaces that another one had until now.
    fn inherit(&mut self, activity: &str, content: &Content, heirs: &BTreeMap<String, String>) {
        let is_back = |message: &&Value| {
            let surface = target_of(message).unwrap_or_default();
            heirs.get(surface).is_some_and(|heir| heir == activity)
                && self.owner(surface) != Some(activity)
        };
        let messages: Vec<&Value> = messages_of(content).iter().filter(is_back).collect();
        if !messages.is_empty() {
            self.paint(activity, &messages, false);
            self.count_painted(activity, messages);
        }
    }

    /// 2.7: what these messages made, and is the activity's, had its full paint. One that is made twice has the place
    /// of the first time.
    fn count_painted<'a>(&mut self, activity: &str, messages: impl IntoIterator<Item = &'a Value>) {
        let made = messages.into_iter();
        let made = made.filter_map(|message| surface_of(message, "createSurface"));
        let mut seen = BTreeSet::new();
        let made: Vec<String> = made
            .filter(|id| self.owner(id) == Some(activity) && seen.insert(id.clone()))
            .collect();
        self.sure.retain(|id| !seen.contains(id));
        self.sure.extend(made);
    }

    /// An activity that is gone takes its surfaces with it.
    fn drop_activity(&mut self, activity: &str) {
        self.held.retain(|(id, _)| id != activity);
        self.paint(activity, &[], true);
    }

    /// A full paint: the surfaces that these messages make are made anew, and with `is_whole` what the activity drew
    /// before, and does not any more, goes.
    fn paint(&mut self, activity: &str, messages: &[&Value], is_whole: bool) {
        let mut old = match is_whole {
            true => self.owned.remove(activity).unwrap_or_default(),
            false => Vec::new(),
        };
        old.extend(
            messages
                .iter()
                .filter_map(|it| surface_of(it, "createSurface")),
        );
        for id in old {
            if self.shown.surface(&id).is_some() {
                let gone = message("deleteSurface", &json!({"surfaceId": id}));
                self.shown
                    .check(&gone)
                    .expect("a surface that is there can go");
            }
            self.disown(&id);
        }
        for message in messages {
            self.apply(activity, message);
        }
    }

    /// 2.4: the messages that one event brought after the others of its activity.
    fn append(&mut self, activity: &str, added: &[Value]) {
        let mut content = self.content(activity).cloned().unwrap_or_default();
        let messages = content.entry(OPERATIONS.to_owned()).or_insert(json!([]));
        if let Some(messages) = messages.as_array_mut() {
            messages.extend_from_slice(added);
        }
        self.hold(activity, content.clone());
        // It takes a surface over, and the page needs all of it for that.
        let is_anothers = |id: &String| self.owner(id).is_some_and(|owner| owner != activity);
        if created_by(added).iter().any(is_anothers) {
            self.draw(activity, &content, &BTreeMap::new(), false);
            return;
        }
        for message in added {
            self.apply(activity, message);
        }
        self.count_painted(activity, added);
    }

    fn disown(&mut self, surface_id: &str) {
        for surfaces in self.owned.values_mut() {
            surfaces.retain(|id| id != surface_id);
        }
        self.sure.retain(|id| id != surface_id);
    }

    fn apply(&mut self, activity: &str, message: &Value) {
        // 2.5: a surface is its last activity's, and an older one draws nothing on it.
        let made = surface_of(message, "createSurface");
        let target = target_of(message).filter(|_| made.is_none());
        if let Some((id, owner)) = target.and_then(|id| Some((id, self.owner(id)?))) {
            assert!(
                owner == activity,
                "a page draws nothing of {activity:?} on the surface {id:?}, which {owner:?} drew last\n{message}"
            );
        }
        if let Err(problems) = self.shown.check(message) {
            panic!(
                "a page refuses a message of {activity:?}{}\n{message}",
                list(&problems)
            );
        }
        if let Some(gone) = surface_of(message, "deleteSurface") {
            self.disown(&gone);
        }
        if let Some(made) = made {
            self.disown(&made);
            self.owned
                .entry(activity.to_owned())
                .or_default()
                .push(made);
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

/// The A2UI messages of an activity. A content without them, such as a status, draws nothing.
fn messages_of(content: &Content) -> &[Value] {
    let messages = content.get(OPERATIONS).and_then(Value::as_array);
    messages.map_or(&[][..], Vec::as_slice)
}

/// The surfaces that these messages create.
fn created_by(messages: &[Value]) -> BTreeSet<String> {
    let made = messages.iter();
    made.filter_map(|message| surface_of(message, "createSurface"))
        .collect()
}

/// The surface that a message is about.
fn target_of(message: &Value) -> Option<&str> {
    let kinds = [
        "createSurface",
        "updateComponents",
        "updateDataModel",
        "deleteSurface",
    ];
    let body = kinds.iter().find_map(|kind| message.get(kind)?.as_object());
    body?.get("surfaceId")?.as_str()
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
