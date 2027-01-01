//! What a person did on a surface, taken only when this server offered it.

use std::collections::{BTreeMap, BTreeSet};
use std::fmt;
use std::sync::Arc;

use serde::{Deserialize, Serialize};
use serde_json::{json, Map, Value};

use crate::catalog::Catalog;
use crate::check::{actions, holds_binding, judge_answer, Problem, Scope};
#[cfg(all(feature = "conversation", feature = "agent"))]
use crate::conversation::reads::Writes;
use crate::surface::{message, typed, Surface};
#[cfg(all(feature = "conversation", feature = "agent"))]
use crate::topology::Ways;
use crate::types::{ActionMessage, RendererToAgentMessage};
use crate::validate::SurfaceState;

/// How many actions a thread remembers as taken.
const MAX_TAKEN: usize = 256;
/// How many surfaces a thread keeps the offers of: as many as it keeps activities. A page holds 32, but each page
/// that a server writes is a new one, and none of them says that it has gone.
const MAX_OFFERED: usize = 64;

/// The actions a thread's surfaces offer, and which surfaces return their data.
///
/// It is plain data for a thread store to keep, one for each thread, in memory or as JSON. An action that was
/// offered on another thread is not in it, so it is refused. A new thread has the empty one, the default.
/// A member that a later version of this crate adds is passed over, so a release can be taken back.
///
/// It holds the last 64 surfaces that offered something. The one that did so longest ago goes first. A press on such
/// a one is refused, as after a restart, and counts again when the surface was sent once more.
///
/// Hold the thread's lock, or its row, from [`decode_action`] until the change is saved.
#[derive(Debug, Clone, PartialEq, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct IssuedActions {
    surfaces: BTreeMap<String, IssuedSurface>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    taken: Vec<Press>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct IssuedSurface {
    /// Larger than that of the surfaces that offered something before it. See [`IssuedActions::put`].
    #[serde(default)]
    offered: u64,
    send_data_model: bool,
    actions: Vec<IssuedAction>,
    /// Absent in what an older release kept, and in what a build without a conversation and a model kit offers.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    wrote: Option<Wrote>,
}

/// What the components and the functions of the application's own catalogs may have written into the data of a surface
/// since the page has it. What they wrote stays in the page's data when the next answer of a model takes them away, so
/// it is kept until the surface is removed, which takes the data with it (AS-29, `conversation::reads`).
#[derive(Debug, Clone, PartialEq, Default, Serialize, Deserialize)]
pub(crate) struct Wrote {
    /// The members of the data that a setting of such a component was bound to.
    #[serde(default, skip_serializing_if = "BTreeSet::is_empty")]
    pub(crate) members: BTreeSet<String>,
    /// Any member may have been written.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub(crate) anywhere: bool,
}

/// An action as a component offers it.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct IssuedAction {
    component_id: String,
    component: String,
    catalog_id: String,
    /// The JSON Pointer to it, from the component.
    path: String,
    name: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    user_message: Option<Value>,
    /// As it was sent, with its bindings and calls.
    context: Map<String, Value>,
    /// One letter for each entry of the context, in the order of their names: what the entry reads, as it was
    /// decided from the surface when the action was offered (AS-29, `conversation::reads`). Nothing else of the
    /// surface is kept. Absent for a context without entries, in what an older release kept, and in what a build
    /// without a conversation and a model kit offers.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    marks: Option<String>,
}

/// An offer that a press fits, as the server wrote it: for whoever has to know where an entry of the context came from,
/// and not only what it is.
#[cfg(all(feature = "conversation", feature = "agent"))]
#[derive(Debug, Clone, PartialEq)]
pub(crate) struct Offered {
    /// The context with its bindings and calls.
    pub(crate) context: Map<String, Value>,
    /// See `IssuedAction::marks`.
    pub(crate) marks: Option<String>,
}

/// One press of one button. A retry of it has the same time, and a new press another.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Press {
    surface_id: String,
    component_id: String,
    name: String,
    timestamp: String,
}

impl IssuedActions {
    /// Records what a surface offers now, in place of what it offered before. Call it with every surface that
    /// is sent, whether it goes as a full paint or as changes.
    pub fn issue(&mut self, surface: &Surface) {
        if let Some(state) = surface.state() {
            self.offer(surface.id(), state, surface.returns_data());
        }
    }

    /// The same for a surface that a [`Validator`](crate::Validator) holds, such as one that a model wrote.
    ///
    /// `send_data_model` says whether [`read_data_model`](crate::read_data_model) takes its data back. Only the
    /// application's own code decides that. A message that says so may be a model's, so none is asked.
    pub fn issue_state(&mut self, surface_id: &str, state: &SurfaceState, send_data_model: bool) {
        self.offer(surface_id, state, send_data_model);
    }

    fn offer(&mut self, surface_id: &str, state: &SurfaceState, send_data_model: bool) {
        let mut offered = Vec::new();
        #[cfg(all(feature = "conversation", feature = "agent"))]
        let mut ways = Ways::new();
        #[cfg(all(feature = "conversation", feature = "agent"))]
        let writes = Writes::of(state, &mut ways).after(self.wrote(surface_id));
        for (component_id, component, catalog) in state.drawn() {
            let scope = Scope::new(std::slice::from_ref(catalog), Some(catalog.id()));
            for path in actions(component, &scope) {
                let event = component.pointer(&path).and_then(|it| it.get("event"));
                // The other kind of action is a function that runs in the page.
                let Some(Value::String(name)) = event.and_then(|event| event.get("name")) else {
                    continue;
                };
                let context = event.and_then(|event| event.get("context")?.as_object());
                let context = context.cloned().unwrap_or_default();
                #[cfg(all(feature = "conversation", feature = "agent"))]
                let marks =
                    writes.marks(&context, state.rows_of(&component_id, &mut ways).as_ref());
                #[cfg(not(all(feature = "conversation", feature = "agent")))]
                let marks = None;
                offered.push(IssuedAction {
                    component_id: component_id.clone(),
                    component: component["component"]
                        .as_str()
                        .unwrap_or_default()
                        .to_owned(),
                    catalog_id: catalog.id().to_owned(),
                    path,
                    name: name.clone(),
                    user_message: event.and_then(|event| event.get("userMessage").cloned()),
                    context,
                    marks,
                });
            }
        }
        self.put(surface_id, send_data_model, offered);
        #[cfg(all(feature = "conversation", feature = "agent"))]
        self.note(surface_id, writes.wrote());
    }

    /// What is known of what the application's own components wrote on a surface. `None` for a surface that is not
    /// among these, and for one that was kept without it.
    #[cfg(all(feature = "conversation", feature = "agent"))]
    pub(crate) fn wrote(&self, surface_id: &str) -> Option<&Wrote> {
        self.surfaces.get(surface_id)?.wrote.as_ref()
    }

    /// Adds to what is known of it, for a surface that is among these.
    #[cfg(all(feature = "conversation", feature = "agent"))]
    pub(crate) fn note(&mut self, surface_id: &str, wrote: Wrote) {
        if let Some(surface) = self.surfaces.get_mut(surface_id) {
            surface.wrote.get_or_insert_default().add(wrote);
        }
    }

    /// Puts what a surface offers in place of what it offered. What was written on it stays known.
    fn put(&mut self, surface_id: &str, send_data_model: bool, actions: Vec<IssuedAction>) {
        let newer = |than: u64| {
            let all = self.surfaces.values();
            all.filter(|it| it.offered > than).count()
        };
        let old = self.surfaces.get(surface_id).map(|it| it.offered);
        // One that is among the last keeps its place. So a page that is loaded again leaves the thread as it was.
        let offered = old.filter(|old| newer(*old) < MAX_OFFERED / 2);
        let offered = offered.unwrap_or_else(|| {
            let last = self.surfaces.values().map(|it| it.offered).max();
            last.unwrap_or_default() + 1
        });
        let old = self.surfaces.get_mut(surface_id);
        let wrote = old.and_then(|old| old.wrote.take());
        let issued = IssuedSurface {
            offered,
            send_data_model,
            actions,
            wrote,
        };
        self.surfaces.insert(surface_id.to_owned(), issued);
        if self.surfaces.len() > MAX_OFFERED {
            let oldest = self.surfaces.iter().min_by_key(|(_, it)| it.offered);
            if let Some(id) = oldest.map(|(id, _)| id.clone()) {
                self.surfaces.remove(&id);
            }
        }
    }

    /// Records a surface that is on the page and offers nothing now, such as one that is still being written.
    #[cfg(feature = "agui")]
    pub(crate) fn offer_nothing(&mut self, surface_id: &str, send_data_model: bool) {
        self.put(surface_id, send_data_model, Vec::new());
    }

    /// What a surface offers now, to put back later.
    #[cfg(feature = "conversation")]
    pub(crate) fn surface(&self, surface_id: &str) -> Option<&IssuedSurface> {
        self.surfaces.get(surface_id)
    }

    #[cfg(feature = "conversation")]
    pub(crate) fn put_back(&mut self, surface_id: &str, mut offers: IssuedSurface) {
        // What was found since `offers` was taken is more than it has.
        let now = self.surfaces.get_mut(surface_id);
        offers.wrote = now.and_then(|now| now.wrote.take()).or(offers.wrote);
        self.surfaces.insert(surface_id.to_owned(), offers);
    }

    /// The entries of every context that is offered, with their bindings and calls.
    #[cfg(all(feature = "conversation", feature = "agent"))]
    pub(crate) fn entries(&self) -> impl Iterator<Item = &Value> {
        let actions = self.surfaces.values().flat_map(|surface| &surface.actions);
        actions.flat_map(|action| action.context.values())
    }

    /// Forgets a surface that was deleted: nothing on it can be used any more, and its data has gone with it.
    pub fn withdraw(&mut self, surface_id: &str) {
        self.surfaces.remove(surface_id);
    }

    /// Lets one press count once. Call it for an action that must not run twice, before it runs.
    ///
    /// The same press sent again, by a retry or a second tab, is refused. A later press of the same button is
    /// another press: to offer a button for one press only, send the surface without it.
    /// The thread remembers its last 256.
    ///
    /// # Errors
    ///
    /// [`ActionError::Repeated`] when the press was taken before.
    pub fn take_once(&mut self, action: &DecodedAction) -> Result<(), ActionError> {
        let press = Press {
            surface_id: action.surface_id.clone(),
            component_id: action.component_id.clone(),
            name: action.name.clone(),
            timestamp: action.timestamp.clone(),
        };
        if self.taken.contains(&press) {
            return Err(ActionError::Repeated);
        }
        if self.taken.len() >= MAX_TAKEN {
            self.taken.remove(0);
        }
        self.taken.push(press);
        Ok(())
    }

    /// Whether a surface that is there was created to return its data. `None` for one that is not there.
    pub(crate) fn sends_data_model(&self, surface_id: &str) -> Option<bool> {
        Some(self.surfaces.get(surface_id)?.send_data_model)
    }
}

/// An action this server offered, as a person used it.
///
/// That it was offered says nothing of whether this person may do it. The application decides that.
#[derive(Debug, Clone, PartialEq)]
#[non_exhaustive]
pub struct DecodedAction {
    /// The name the server gave the event.
    pub name: String,
    /// The surface it was used on.
    pub surface_id: String,
    /// The component it was used on. Every row of a list has the same one.
    pub component_id: String,
    /// When, by the clock of the page.
    pub timestamp: String,
    /// What the event says a person did, in words.
    pub user_message: Option<String>,
    /// The entries the server gave the event. What it wrote out is as it wrote it. What it bound or had
    /// computed is **what the page sent, which is user input**, and is missing when it stood for nothing.
    ///
    /// `serde_json::from_value(Value::Object(action.context))` reads it into a type of the application.
    pub context: Map<String, Value>,
}

impl DecodedAction {
    /// An entry of the context as text, and an empty one where the entry is missing or is no text. It is what the
    /// page sent: look up what it names.
    #[must_use]
    pub fn text(&self, entry: &str) -> &str {
        let value = self.context.get(entry);
        value.and_then(Value::as_str).unwrap_or_default()
    }
}

/// Why an action was not taken. Nothing of it may run.
#[derive(Debug, Clone, PartialEq)]
#[non_exhaustive]
pub enum ActionError {
    /// It is not an action as the standard writes it.
    Malformed(Vec<Problem>),
    /// No surface of this thread offers it now.
    NotIssued,
    /// This entry of the context, or `userMessage`, is not what the server offered or its catalog describes.
    Context {
        /// The name of the entry.
        entry: String,
    },
    /// The catalog of the component is not among those given, so the context cannot be judged.
    CatalogNotFound {
        /// The `catalogId` of the component.
        id: String,
    },
    /// The press was taken before.
    Repeated,
}

impl ActionError {
    /// A code for the page, such as `ACTION_NOT_ISSUED`.
    #[must_use]
    pub fn code(&self) -> &'static str {
        match self {
            Self::Malformed(_) => "ACTION_MALFORMED",
            Self::NotIssued => "ACTION_NOT_ISSUED",
            Self::Context { .. } => "ACTION_CONTEXT",
            Self::CatalogNotFound { .. } => "ACTION_CATALOG_NOT_FOUND",
            Self::Repeated => "ACTION_REPEATED",
        }
    }
}

impl fmt::Display for ActionError {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::Malformed(problems) => {
                formatter.write_str("the action is malformed")?;
                let mut problems = problems.iter();
                problems.try_for_each(|problem| write!(formatter, "; {problem}"))
            }
            Self::NotIssued => formatter.write_str("no surface of this thread offers this action"),
            Self::Context { entry } => {
                write!(
                    formatter,
                    "{entry:?} is not what the action was offered with"
                )
            }
            Self::CatalogNotFound { id } => write!(formatter, "the catalog {id:?} is not here"),
            Self::Repeated => formatter.write_str("this press was taken before"),
        }
    }
}

impl std::error::Error for ActionError {}

/// Reads a message of a page: an action, an error, or one of the two about function calls.
///
/// It holds the message to the standard's schema and to the caps, and says nothing about whether this server
/// asked for it.
///
/// # Errors
///
/// Every reason it is not one of the standard's messages, up to 100.
pub fn read_message(message: &Value) -> Result<RendererToAgentMessage, Vec<Problem>> {
    let problems = judge_answer(message);
    if problems.is_empty() {
        typed(message.clone())
    } else {
        Err(problems)
    }
}

/// Reads what a person did, from the bare body of the standard's `action` as a page sends it.
///
/// It is taken when a surface of this thread offers an action of this name on this component now, and when its
/// context has the entries of the offer and no other. An entry the server wrote out has to come back as it
/// was. One it bound or had computed may be anything, unless the component's catalog declares its actions
/// (`metadata.extensions.dev_getforma_actions`): then it has to fit what is declared.
///
/// # Errors
///
/// Why it is not taken.
pub fn decode_action(
    action: &Value,
    issued: &IssuedActions,
    catalogs: &[Arc<Catalog>],
) -> Result<DecodedAction, ActionError> {
    decode(action, issued, catalogs).map(|(action, _)| action)
}

/// The same, with every offer that the press fits: at least one. Nothing in a press says which of them was used.
#[cfg(all(feature = "conversation", feature = "agent"))]
pub(crate) fn decode_offered(
    action: &Value,
    issued: &IssuedActions,
    catalogs: &[Arc<Catalog>],
) -> Result<(DecodedAction, Vec<Offered>), ActionError> {
    let (action, offers) = decode(action, issued, catalogs)?;
    let offered = offers.into_iter().map(|offer| Offered {
        context: offer.context.clone(),
        marks: offer.marks.clone(),
    });
    Ok((action, offered.collect()))
}

fn decode<'a>(
    action: &Value,
    issued: &'a IssuedActions,
    catalogs: &[Arc<Catalog>],
) -> Result<(DecodedAction, Vec<&'a IssuedAction>), ActionError> {
    let message = message("action", action.clone());
    let problems = judge_answer(&message);
    if !problems.is_empty() {
        return Err(ActionError::Malformed(problems));
    }
    let ActionMessage { action, .. } = typed(message).map_err(ActionError::Malformed)?;

    let offers = issued.surfaces.get(&action.surface_id);
    let offers = offers.into_iter().flat_map(|surface| &surface.actions);
    let offers = offers.filter(|offer| {
        offer.component_id == action.source_component_id
            && offer.name == action.name
            && action
                .catalog_id
                .as_ref()
                .is_none_or(|id| *id == offer.catalog_id)
    });
    // One component may offer the same name twice, each time with another context. The press is read as the first that
    // it fits.
    let mut refused = ActionError::NotIssued;
    let mut taken = None;
    let mut fitting = Vec::new();
    for offer in offers {
        match offer.context(&action.context, catalogs) {
            Ok(context) => {
                if let Some(said) = &action.user_message {
                    let offered = offer.user_message.as_ref();
                    if offered
                        .and_then(|it| resolved(it, Some(&json!(said))))
                        .is_none()
                    {
                        let entry = "userMessage".to_owned();
                        refused = ActionError::Context { entry };
                        continue;
                    }
                }
                taken.get_or_insert(context);
                fitting.push(offer);
            }
            Err(error) => refused = error,
        }
    }
    let decoded = DecodedAction {
        name: action.name,
        surface_id: action.surface_id,
        component_id: action.source_component_id,
        timestamp: action.timestamp,
        user_message: action.user_message,
        context: taken.ok_or(refused)?,
    };
    Ok((decoded, fitting))
}

impl IssuedAction {
    /// The context to hand on, when what the page sent is an answer to this offer.
    fn context(
        &self,
        sent: &BTreeMap<String, Value>,
        catalogs: &[Arc<Catalog>],
    ) -> Result<Map<String, Value>, ActionError> {
        let wrong = |entry: &String| ActionError::Context {
            entry: entry.clone(),
        };
        if let Some(extra) = sent.keys().find(|entry| !self.context.contains_key(*entry)) {
            return Err(wrong(extra));
        }
        let catalog = catalogs.iter().find(|it| it.id() == self.catalog_id);
        let catalog = catalog.ok_or_else(|| ActionError::CatalogNotFound {
            id: self.catalog_id.clone(),
        })?;
        let mut context = Map::new();
        for (entry, offered) in &self.context {
            let value = resolved(offered, sent.get(entry)).ok_or_else(|| wrong(entry))?;
            let Some(value) = value else { continue };
            if !catalog.context_fits(&self.component, &self.path, entry, &value) {
                return Err(wrong(entry));
            }
            context.insert(entry.clone(), value);
        }
        Ok(context)
    }
}

/// What a value of an offer stands for, when the page sent this for it. The outer `None` refuses it, and the
/// inner one is a binding that stood for nothing, which a page leaves out.
///
/// It goes through a value as `resolveDynamic` of the browser's engine does.
fn resolved(offered: &Value, sent: Option<&Value>) -> Option<Option<Value>> {
    let same = match (offered, sent) {
        (Value::Object(object), _)
            if object.contains_key("@path") || object.contains_key("@call") =>
        {
            // What came back is a value. It must not turn into a binding when the application uses it.
            return (!sent.is_some_and(holds_binding)).then(|| sent.cloned());
        }
        (Value::Object(object), Some(Value::Object(sent))) => {
            let mut whole = Map::new();
            for (name, member) in object {
                // A name of the data that starts with an `@` is written with two.
                let name = name
                    .strip_prefix('@')
                    .filter(|rest| rest.starts_with('@'))
                    .unwrap_or(name);
                if let Some(member) = resolved(member, sent.get(name))? {
                    whole.insert(name.to_owned(), member);
                }
            }
            let known = sent.keys().all(|name| whole.contains_key(name));
            return known.then_some(Some(Value::Object(whole)));
        }
        (Value::Array(items), Some(Value::Array(sent))) => {
            if items.len() != sent.len() {
                return None;
            }
            let items = items.iter().zip(sent);
            let items =
                items.map(|(item, sent)| Some(resolved(item, Some(sent))?.unwrap_or(Value::Null)));
            return Some(Some(Value::Array(items.collect::<Option<_>>()?)));
        }
        // A page writes 1.0 as 1, and rounds what does not fit a double.
        (Value::Number(offered), Some(Value::Number(sent))) => offered.as_f64() == sent.as_f64(),
        (offered, sent) => Some(offered) == sent,
    };
    same.then(|| Some(offered.clone()))
}
