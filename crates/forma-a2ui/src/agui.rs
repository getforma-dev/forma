//! A2UI inside AG-UI, the server's half. `docs/design/agent-ui/BRIDGE.md` is the contract, and the numbers in
//! the comments are its sections.
//!
//! [`PageRequest`] is what a request says about the page's surfaces. [`PageSurfaces`] is what a server keeps of
//! them with the thread, and makes the [`SurfaceUpdate`] that takes the page to the next one.

use std::collections::{BTreeMap, BTreeSet};
use std::sync::Arc;
use std::time::SystemTime;

use forma_ag_ui::sse::frame;
use forma_ag_ui::types::{
    ActivityDeltaEvent, ActivityMessage, ActivitySnapshotEvent, AddOperation, Event,
    JsonPatchOperation,
};
use forma_ag_ui::{
    count_values, DefaultTrustPolicy, PersonAction, Rejection, Run, RunError, Sink, Thread,
    TrustedInput,
};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

#[cfg(not(all(feature = "conversation", feature = "agent")))]
use crate::action::decode_action;
#[cfg(feature = "conversation")]
use crate::action::IssuedSurface;
#[cfg(all(feature = "conversation", feature = "agent"))]
use crate::action::{decode_offered, Offered, Wrote};
use crate::action::{read_message, ActionError, DecodedAction, IssuedActions};
use crate::capabilities::{CapabilitiesError, ServedCatalogs, RENDERER_CAPABILITIES};
use crate::catalog::Catalog;
use crate::check::{refusal_of, Problem};
#[cfg(all(feature = "conversation", feature = "agent"))]
use crate::conversation::reads::{is_known_catalog, Writes};
use crate::diff::{compare, json_bytes, of_both};
#[cfg(feature = "conversation")]
use crate::evaluator::same;
use crate::returned_data::read_each;
use crate::surface::{creation, message, Surface, MAX_EVENT};
#[cfg(all(feature = "conversation", feature = "agent"))]
use crate::topology::Ways;
use crate::types::{
    AgentToRendererMessage, ErrorCode, RendererDataModel, RendererError, RendererToAgentMessage,
};
use crate::validate::{SurfaceState, ValidationConfig, Validator, MAX_SURFACES};
use crate::PROTOCOL_VERSION;

/// The type of an activity that carries a surface, and how its message id begins (2.1, 2.5).
pub(crate) const ACTIVITY: &str = "a2ui-surface";
/// The key of the messages in its content (2.1).
pub(crate) const OPERATIONS: &str = "a2ui_operations";
/// The key beside them that says of a full paint that what its root does not reach was left behind by an update, so
/// that the page does not report it as a mistake (2.3).
pub(crate) const LEFT_BEHIND: &str = "forma.leftBehind";
/// Forma's additions in `forwardedProps` (4), each with a version of its own.
pub(crate) const FORMA: &str = "forma";
pub(crate) const VERSION: u64 = 1;
/// Under `forma` in the metadata of a full paint: nobody has touched the surface in this run (2.3).
#[cfg(any(feature = "conversation", feature = "testing"))]
pub(crate) const RESTATED: &str = "restated";
/// What a person did, as upstream's middleware reads it (3.2).
pub(crate) const ACTION: &str = "a2uiAction";
/// The page's catalog, as upstream's middleware reads it (3.3).
const CATALOG_CONTEXT: &str = "A2UI Component Schema — available components for generating UI surfaces. Use these component names and properties when creating A2UI operations.";
/// A page keeps no more error reports than this for a request (3.1).
const MAX_MESSAGES: usize = 32;
/// The messages that a surface's activity gathers after a full paint. The next one starts it anew, so what a
/// thread keeps of a surface, and what a page is given again after a reload, has a bound.
const MAX_CHANGES: usize = 256;
/// The surfaces that a request names beside the first one, and the bytes of their names together (4.1).
pub(crate) const MAX_OTHERS: usize = 16;
pub(crate) const MAX_OTHERS_BYTES: usize = 1_024;
/// The name under which a thread keeps its [`PageSurfaces`].
const KEPT: &str = "forma.a2ui";
/// A page takes no change that makes an activity hold more than 100,000 JSON values. It asks for changes only while
/// it holds at most half of them, and the other half is for the changes of one run (2.4).
const MAX_CHANGED_VALUES: usize = 50_000;
/// The most bytes of an activity that a thread keeps: a page that is loaded again gets it as one event, with 1,024 bytes
/// of room around it. A thread drops a longer one, and that page is then without the surface (2.4).
const MAX_KEPT: usize = 1_047_552;
/// How many components one run reads of a surface that it writes, for what the application's own ones wrote there: a
/// surface of 300 components that are all sent again one by one. Past that anything may have been written.
#[cfg(all(feature = "conversation", feature = "agent"))]
const MAX_READ: usize = 100_000;

/// Lets a policy take what a page says about its surfaces: two keys of `forwardedProps` and one context entry.
///
/// Without it all of that is dropped. Every request then asks for a full paint with the server's first catalog,
/// and no press arrives.
///
/// ```
/// use forma_a2ui::agui::allow_surfaces;
/// use forma_ag_ui::DefaultTrustPolicy;
///
/// let policy = allow_surfaces(DefaultTrustPolicy::new());
/// ```
#[must_use]
pub fn allow_surfaces(policy: DefaultTrustPolicy) -> DefaultTrustPolicy {
    policy
        .allow_forwarded_prop(ACTION)
        .allow_forwarded_prop(FORMA)
        .allow_context(CATALOG_CONTEXT)
}

/// What a request says about the surfaces on its page.
#[derive(Debug, Clone)]
#[non_exhaustive]
pub struct PageRequest {
    /// The catalogs that the page and the server both have, the page's preferred one first. Draw with these. A page
    /// that names none is taken to have the first one of the server, and no other.
    pub catalogs: Vec<Arc<Catalog>>,
    /// What the request is for.
    pub asks: Asks,
    /// The data of the surfaces that return it. **It is user input.** What the page returns for a surface that
    /// this thread does not have, or did not create to return its data, is not in it.
    pub data: Option<RendererDataModel>,
    /// What went wrong on the page since its last request, such as a message it refused. The words are the page's.
    /// Whether an error is there can depend on the data of the page, also of a surface that does not return it. So it
    /// is for your log, and not for a model or a remote agent that was not told that data.
    pub errors: Vec<RendererError>,
    /// What was not taken of the request, each with the reason. For the log: none of it fails the request.
    pub ignored: Vec<String>,
    /// The surface the page wants changes for, and the state it was drawn from.
    shows: Option<(String, Value)>,
    /// The other surfaces that the page has as this thread has them (4.1).
    others: BTreeSet<String>,
    /// Whether it names a surface at all, and has the thread's last run. Only a page whose last run came to its
    /// end does (2.7).
    is_whole: bool,
    /// Whether anything that was read says which catalogs the page has.
    #[cfg(feature = "conversation")]
    names_catalogs: bool,
    /// The returned surfaces that the page has from its document and from no run yet: their data is what the document
    /// brought, and what a person entered since (3.3).
    #[cfg(feature = "conversation")]
    from_document: BTreeSet<String>,
    /// The surface of a refused press, and whether this thread has a record of it.
    #[cfg(feature = "conversation")]
    refused_on: Option<(String, bool)>,
    /// Why the page is of another release than the server: [`ServedCatalogs::other_release`].
    #[cfg(feature = "conversation")]
    other_release: Option<CapabilitiesError>,
    /// The offers that the press of [`Asks::Action`] fits.
    #[cfg(all(feature = "conversation", feature = "agent"))]
    offered: Vec<Offered>,
}

/// What a request is for, in the order in which a server looks (4.2).
///
/// Answers to interrupts and results of page tools can come with any of them. Settle those first.
#[derive(Debug, Clone, PartialEq)]
#[non_exhaustive]
pub enum Asks {
    /// A person used a surface. Whether this person may do it is for the application to decide.
    Action(DecodedAction),
    /// A person used something that this server does not offer now, such as a button on a surface that was
    /// replaced. Do nothing of it, and draw the surface as it is: the page may show an old one. When this thread
    /// has the surface, [`PageRequest::shown`] is `None` for it, so the page gets all of it.
    Refused(ActionError),
    /// The person said something: [`TrustedInput::question`].
    Question,
    /// The surface for the state in the request, and nothing else. Undo asks for it, and so does a page that
    /// was just opened.
    Paint,
}

impl PageRequest {
    /// Reads what the page says, before the run starts:
    ///
    /// ```ignore
    /// let page = PageRequest::read(request.input(), &served, &surfaces, SystemTime::now())?;
    /// ```
    ///
    /// `surfaces` are those of this thread. What has another version than this server reads, or another form than
    /// the standard's, is passed over and named in `ignored`. The page then gets a full paint.
    ///
    /// # Errors
    ///
    /// When the page and the server have no catalog in common. As a [`Rejection`] it is an HTTP 422 with the code
    /// `A2UI_CATALOG_MISMATCH`, which `?` makes of it in a handler.
    pub fn read(
        input: &TrustedInput,
        served: &ServedCatalogs,
        surfaces: &PageSurfaces,
        now: SystemTime,
    ) -> Result<Self, CapabilitiesError> {
        let mut ignored = Vec::new();
        let props = input.forwarded_props();
        let forma = props.get(FORMA).and_then(Value::as_object);
        let mut addition = |name: &str| {
            let member = forma?.get(name)?;
            let known = member.get("version").and_then(Value::as_u64) == Some(VERSION);
            if !known {
                ignored.push(format!(
                    "{FORMA}.{name}: not of a version this server reads"
                ));
            }
            member.as_object().filter(|_| known)
        };
        let (shows, paint, a2ui) = (addition("surface"), addition("paint"), addition("a2ui"));

        // In this order (3.3): the action is judged against what the person saw.
        let declared = a2ui.and_then(|a2ui| a2ui.get(RENDERER_CAPABILITIES));
        let described = declared.is_none().then(|| described(input)).flatten();
        let declared = declared.or(described.as_ref());
        let mut catalogs = served.agree(declared, now)?;
        if declared.is_none() {
            // Nothing says what this page has, so it is taken to have the server's default and no other (3.3).
            catalogs.truncate(1);
        }
        #[cfg(feature = "conversation")]
        let other_release = served.other_release(declared, now);
        let data = a2ui.and_then(|a2ui| a2ui.get("a2uiRendererDataModel"));
        let data = data.and_then(|data| {
            let mut ignore = |problems: &[Problem]| {
                ignored.push(format!("the data model: {}", first(problems)));
            };
            match read_each(data, &surfaces.issued) {
                Ok((model, refused)) => {
                    // A page has no more surfaces than this, so what is over it is no page's.
                    refused.chunks(1).take(MAX_SURFACES).for_each(ignore);
                    Some(model)
                }
                Err(problems) => {
                    ignore(&problems);
                    None
                }
            }
        });
        #[cfg(feature = "conversation")]
        let from_document = {
            let ids = a2ui.and_then(|it| it.get("fromDocument")?.as_array());
            let ids = ids.into_iter().flatten().filter_map(Value::as_str);
            let is_returned = |id: &&str| {
                let data: Option<&RendererDataModel> = data.as_ref();
                data.is_some_and(|data| data.surfaces.contains_key(*id))
            };
            ids.filter(is_returned).map(str::to_owned).collect()
        };
        let messages = a2ui.and_then(|a2ui| a2ui.get("messages"));
        let errors = messages.map_or_else(Vec::new, |messages| errors_in(messages, &mut ignored));

        let action = props.get(ACTION).and_then(|it| it.get("userAction"));
        let action = action.filter(|action| !action.is_null());
        #[cfg(all(feature = "conversation", feature = "agent"))]
        let (decoded, offered) =
            match action.map(|action| decode_offered(action, &surfaces.issued, &catalogs)) {
                Some(Ok((action, offered))) => (Some(Ok(action)), offered),
                Some(Err(error)) => (Some(Err(error)), Vec::new()),
                None => (None, Vec::new()),
            };
        #[cfg(not(all(feature = "conversation", feature = "agent")))]
        let decoded = action.map(|action| decode_action(action, &surfaces.issued, &catalogs));
        let asks = match decoded {
            Some(Ok(action)) => Asks::Action(action),
            Some(Err(error)) => Asks::Refused(error),
            None if paint.is_some() || input.question().is_none() => Asks::Paint,
            None => Asks::Question,
        };
        // For the audit log of the endpoint, if it has one.
        match &asks {
            Asks::Action(action) => input.record_action(PersonAction::Taken {
                name: &action.name,
                surface_id: &action.surface_id,
                component_id: &action.component_id,
                timestamp: &action.timestamp,
                context: &action.context,
            }),
            Asks::Refused(error) => {
                input.record_action(PersonAction::Refused { code: error.code() });
            }
            Asks::Question | Asks::Paint => {}
        }
        let others = shows.and_then(|shows| {
            let others = others_in(shows.get("others")?);
            if others.is_none() {
                ignored.push(format!("{FORMA}.surface.others: no list of at most {MAX_OTHERS} names with {MAX_OTHERS_BYTES} bytes"));
            }
            others
        });
        let shows = shows.and_then(|shows| {
            let state = shows.get("shows").unwrap_or(input.state());
            let id = shows.get("surfaceId").and_then(Value::as_str);
            if id.is_none() {
                ignored.push(format!("{FORMA}.surface: it names no surface"));
            }
            Some((id?.to_owned(), state.clone()))
        });
        // It may have missed a run, or another tab had one. Then it has another copy than it says, or than this
        // server sent last.
        let shows = shows.filter(|(_, state)| input.page_shows(state));
        let is_whole = shows.is_some();
        // The page has the surface, and a button on it that this server does not offer there. So it was drawn by
        // another release, and the difference between two surfaces of this one would not show it (6).
        // One that is malformed names nothing.
        let refused = action.filter(
            |_| matches!(&asks, Asks::Refused(error) if !matches!(error, ActionError::Malformed(_))),
        );
        let refused = refused.and_then(|action| action.get("surfaceId")?.as_str());
        let is_known = |id: &str| surfaces.issued.sends_data_model(id).is_some();
        let may_change = |id: &str| refused != Some(id) || !is_known(id);
        let shows = shows.filter(|(id, _)| may_change(id));
        // Nothing says which state these were drawn from, and a run may save another one without drawing them. So they
        // count only for a page that names the thread's last run, and is taken to have what that run left. `Null` is no
        // state that a run leaves: where the state is the page's, this holds only before the thread's first run.
        let mut others = others
            .filter(|_| is_whole && input.page_shows(&Value::Null))
            .unwrap_or_default();
        others.retain(|id| may_change(id) && shows.as_ref().is_none_or(|(first, _)| first != id));
        #[cfg(feature = "conversation")]
        let refused_on = refused.map(|id| (id.to_owned(), is_known(id)));
        Ok(Self {
            catalogs,
            asks,
            data,
            errors,
            ignored,
            shows,
            others,
            is_whole,
            #[cfg(feature = "conversation")]
            names_catalogs: declared.is_some(),
            #[cfg(feature = "conversation")]
            from_document,
            #[cfg(feature = "conversation")]
            refused_on,
            #[cfg(feature = "conversation")]
            other_release,
            #[cfg(all(feature = "conversation", feature = "agent"))]
            offered,
        })
    }

    /// Why the page is of another release than the server, when it is: it has a catalog of the server's in another
    /// version, and in none that the server draws with.
    #[cfg(feature = "conversation")]
    pub(crate) fn other_release(&self) -> Option<&CapabilitiesError> {
        self.other_release.as_ref()
    }

    /// Whether the page says which catalogs it has. One that does not is taken to have the server's first one.
    #[cfg(feature = "conversation")]
    pub(crate) fn names_catalogs(&self) -> bool {
        self.names_catalogs
    }

    /// The page lacks a part of what the thread's last run left, so nothing that it says of its surfaces counts.
    #[cfg(feature = "conversation")]
    pub(crate) fn claims_nothing(&mut self) {
        self.shows = None;
        self.others.clear();
        self.is_whole = false;
    }

    /// The surface of a refused press that this thread has no record of: it was sent in a run whose end was not
    /// saved, or by a thread that was deleted since. Nothing but a removal takes it off the page.
    #[cfg(feature = "conversation")]
    pub(crate) fn unknown(&self) -> Option<&str> {
        let (id, is_known) = self.refused_on.as_ref()?;
        (!is_known).then_some(id)
    }

    /// The offers that the press of this request fits, as the thread kept them. None without a press that was taken.
    #[cfg(all(feature = "conversation", feature = "agent"))]
    pub(crate) fn offered(&self) -> &[Offered] {
        &self.offered
    }

    /// The surface of a refused press.
    #[cfg(feature = "conversation")]
    pub(crate) fn refused_on(&self) -> Option<&str> {
        self.refused_on.as_ref().map(|(id, _)| id.as_str())
    }

    /// The state that the page's copy of a surface was drawn from, when the page has it whole and asks for
    /// changes only. Build the old surface from it, for [`PageSurfaces::show`].
    ///
    /// `None` too when that is not the state this thread's last run left: the page missed a run, or another tab
    /// had one. And `None` for the other surfaces that the page names as its own, because it does not say from which
    /// state those were drawn. [`PageSurfaces::shown`] has them too.
    ///
    /// **The page says so, and it can say anything.** Read it as you read the state. If it does not read, paint in
    /// full. A wrong one spoils that page's own picture and nothing else.
    #[must_use]
    pub fn shown(&self, surface_id: &str) -> Option<&Value> {
        let (id, state) = self.shows.as_ref()?;
        (id == surface_id).then_some(state)
    }

    /// Whether the page has this surface as the thread has it, and so takes a change of it.
    fn has(&self, surface_id: &str) -> bool {
        self.shown(surface_id).is_some() || self.others.contains(surface_id)
    }
}

/// The names beside the first one, when a page may send so many (4.1).
fn others_in(names: &Value) -> Option<BTreeSet<String>> {
    let names = names.as_array()?;
    let ids: Option<Vec<&str>> = names.iter().map(Value::as_str).collect();
    let ids = ids.filter(|ids| {
        let bytes: usize = ids.iter().map(|id| id.len()).sum();
        ids.len() <= MAX_OTHERS && bytes <= MAX_OTHERS_BYTES
    })?;
    Some(ids.into_iter().map(str::to_owned).collect())
}

/// The capabilities of a page that has only the context entry: the one catalog it describes.
fn described(input: &TrustedInput) -> Option<Value> {
    let mut entries = input.context().iter();
    let entry = entries.find(|entry| entry.description == CATALOG_CONTEXT)?;
    let entry: Value = serde_json::from_str(&entry.value).ok()?;
    let id = entry.get("catalogId")?.as_str()?;
    Some(json!({ PROTOCOL_VERSION: { "supportedCatalogIds": [id] } }))
}

/// The error reports in a list of the page's messages (4.3).
fn errors_in(messages: &Value, ignored: &mut Vec<String>) -> Vec<RendererError> {
    let mut errors = Vec::new();
    let mut ignore = |index: usize, why: &str| ignored.push(format!("message {index}: {why}"));
    let Some(messages) = messages.as_array() else {
        ignore(0, "the messages are no list");
        return errors;
    };
    for (index, message) in messages.iter().take(MAX_MESSAGES).enumerate() {
        match read_message(message) {
            Ok(RendererToAgentMessage::Error(message)) => errors.push(message.error),
            Ok(RendererToAgentMessage::Action(_)) => ignore(index, "an action has its own place"),
            Ok(_) => ignore(index, "function calls are not supported"),
            Err(problems) => ignore(index, &first(&problems)),
        }
    }
    if messages.len() > MAX_MESSAGES {
        ignore(MAX_MESSAGES, "this one and those after it are too many");
    }
    errors
}

fn first(problems: &[Problem]) -> String {
    refusal_of(problems).map_or_else(String::new, |problem| problem.to_string())
}

impl From<CapabilitiesError> for Rejection {
    fn from(_: CapabilitiesError) -> Self {
        Self::ByApplication {
            status: 422,
            code: "A2UI_CATALOG_MISMATCH",
            message: "This page is of another version than the server. Load it again.",
        }
    }
}

/// What a server knows of the surfaces on a thread's page. A thread keeps its own: [`of`](Self::of) reads it at the
/// start of a run, and [`keep`](Self::keep) puts it back. So it goes when the thread is deleted or expires.
///
/// It is plain data with serde. As JSON it holds what the surfaces offer, and the names of the members of their data in
/// which something was entered. In memory it also holds the page as it was
/// painted, from what the thread was shown or from the first full paint, and how much was added since. Then no change
/// is sent that such a page would refuse.
///
/// **Keep it before you send the update.** A page that lost the connection still shows the old surface. What the
/// new one does not offer any more can then not be pressed a second time there.
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PageSurfaces {
    issued: IssuedActions,
    /// The surfaces that were taken away since a page last said that it has everything (2.7). The last one is at
    /// the end.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    removed: Vec<String>,
    /// How many messages each surface got since its last full paint.
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    changes: BTreeMap<String, usize>,
    /// The surfaces that are written message by message, and were not written to their end.
    #[serde(default, skip_serializing_if = "BTreeSet::is_empty")]
    writing: BTreeSet<String>,
    /// By surface, the members of its data that hold what somebody entered there, or the agent for them, and no document
    /// brings: the thread has it alone (D92).
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    entered: BTreeMap<String, BTreeSet<String>>,
    /// The same for the run that is under way, to its end: with what somebody changed on the page of this request and
    /// what the agent set. A run may take a surface away while it works and make it again.
    #[cfg(feature = "conversation")]
    #[serde(skip)]
    entered_in_run: BTreeMap<String, BTreeSet<String>>,
    /// The surfaces written message by message that this run wrote something of.
    #[serde(skip)]
    sent: BTreeMap<String, Sent>,
    #[serde(skip)]
    page: Option<Validator>,
    /// The surfaces that [`shown`](Self::shown) gave with what a person typed beside the surface that they used.
    #[serde(skip)]
    typed: BTreeSet<String>,
    /// The surfaces whose activity ends with their removal, as the runs before this one left the thread.
    #[serde(skip)]
    gone: Vec<String>,
    /// What drew the surfaces on the page, until `page` is made of it.
    #[serde(skip)]
    drawn: BTreeMap<String, Vec<Value>>,
    /// By surface, how full its activity is.
    #[serde(skip)]
    logs: BTreeMap<String, Log>,
    /// What the surfaces were that this run writes and has not written to their end.
    #[cfg(feature = "conversation")]
    #[serde(skip)]
    before: BTreeMap<String, Before>,
    /// The surfaces to which this run sent a component that may write into the data, or an earlier run that left them
    /// half written, each with how many components were read so far for what such a one wrote: see `wrote_until`.
    #[cfg(all(feature = "conversation", feature = "agent"))]
    #[serde(skip)]
    read: BTreeMap<String, usize>,
}

/// A surface before a run began to write it, to go back to. Without a state the page did not have it.
#[cfg(feature = "conversation")]
#[derive(Debug, Clone)]
struct Before {
    state: Option<SurfaceState>,
    offers: Option<IssuedSurface>,
    /// Whether an earlier run had left it half written.
    is_half: bool,
}

/// How full the activity of a surface is, which gathers messages until the next full paint (2.4).
#[derive(Debug, Clone, Copy, Default)]
struct Log {
    /// The JSON values that it may hold beyond the half that a page starts a run with.
    values: usize,
    /// Its bytes, as the event that gives all of it.
    bytes: usize,
}

impl Log {
    /// With these messages at its end.
    fn with(self, messages: &[Value]) -> Self {
        // Each has a comma before it.
        let bytes = messages.iter().map(|it| json_bytes(it) + 1);
        Self {
            values: self.values + count(messages),
            bytes: self.bytes + bytes.sum::<usize>(),
        }
    }

    /// Whether a page takes it.
    fn is_taken(self) -> bool {
        self.values <= MAX_CHANGED_VALUES
    }

    /// Whether a thread keeps it.
    fn is_kept(self) -> bool {
        self.bytes <= MAX_KEPT
    }
}

/// What this run sent of a surface that is written message by message.
#[derive(Debug, Clone, Copy, Default)]
struct Sent {
    /// Whether every client has all of it. Only then does a change have what it adds to.
    is_whole: bool,
    /// The messages and the JSON values that came since the last time it went out in full, or was tried to.
    messages: usize,
    values: usize,
    /// How many of either have to come before the next time.
    wait: (usize, usize),
    /// How often it went out with more than half of what an activity may hold, and how often it did not fit.
    large: u32,
    refused: u32,
}

impl Sent {
    /// Whether the surface may go out in full again. To write and to send all of it for each small message would
    /// make the work of one answer the size of the surface times the number of its messages.
    fn may_paint(&self) -> bool {
        self.messages > self.wait.0 || self.values >= self.wait.1
    }

    /// It went out in full, with so many values.
    fn painted(&mut self, values: usize) {
        self.is_whole = true;
        self.wait.0 = MAX_CHANGES;
        if values > MAX_CHANGED_VALUES {
            // Each time twice as long, so that a long answer has it a few times and not once for so many messages.
            self.wait.0 = MAX_CHANGES << self.large.min(16);
            self.large += 1;
        }
        self.wait.1 = values;
        (self.messages, self.values) = (0, 0);
    }

    /// It did not fit. The next message may make it smaller, and after that it is looked at less and less often.
    fn refused(&mut self) {
        self.is_whole = false;
        self.wait = ((1 << self.refused.min(16)) - 1, usize::MAX);
        self.refused += 1;
        (self.messages, self.values) = (0, 0);
    }

    /// `show` took the page to a surface that fits, so nothing is lacking, and what was refused before says nothing of it.
    fn shown(&mut self) {
        if self.does_not_fit() {
            *self = Self::default();
        }
        self.is_whole = true;
        (self.messages, self.values) = (0, 0);
    }

    /// Whether the last try is the one that was refused.
    fn does_not_fit(&self) -> bool {
        self.wait.1 == usize::MAX
    }
}

impl PageSurfaces {
    /// What the thread of this request has kept, with the surfaces as its page was shown them. The default for a
    /// thread that has none.
    #[must_use]
    pub fn of(input: &TrustedInput) -> Self {
        let kept = input.kept(KEPT).map(Self::deserialize);
        let mut surfaces = kept.and_then(Result::ok).unwrap_or_default();
        for activity in input.activities() {
            if let Some((id, messages)) = drawing(activity) {
                // Nothing as a rule: a page names no surface that is over it. One that does gets a full paint.
                let (_, log) = paint(id, activity.content.clone());
                surfaces.logs.insert(id.to_owned(), log);
                let last = messages.last();
                if last.is_some_and(|last| last.get("deleteSurface").is_some()) {
                    surfaces.gone.push(id.to_owned());
                }
                surfaces.drawn.insert(id.to_owned(), messages.clone());
            }
        }
        surfaces
    }

    /// Keeps it with the thread of this run. It is saved when the run ends, however it ends. Call it after each
    /// change, and before you send what [`show`](Self::show) or [`remove`](Self::remove) gave.
    pub fn keep<S: Sink>(&self, run: &mut Run<S>) {
        run.keep(KEPT, json!(self));
    }

    /// What a thread has kept, for a handler that has the thread and no run: the one that writes a page with
    /// [`serve`](Self::serve). The default for a thread that has kept nothing.
    ///
    /// It holds what the surfaces offer and not the page as it was painted: a document that is loaded is a new
    /// page.
    #[must_use]
    pub fn of_thread(thread: &Thread) -> Self {
        let kept = thread.kept(KEPT).map(Self::deserialize);
        kept.and_then(Result::ok).unwrap_or_default()
    }

    /// Keeps it with a thread outside a run, as [`keep`](Self::keep) does in one. **Save the thread before the
    /// response leaves**: a press on a served button is taken only from a thread that has recorded it.
    pub fn keep_in(&self, thread: &mut Thread) {
        thread.keep(KEPT, json!(self));
    }

    /// Whether a page returns the data of this surface with each request.
    #[cfg(all(feature = "conversation", feature = "agent"))]
    pub(crate) fn returns_data(&self, surface_id: &str) -> bool {
        self.issued.sends_data_model(surface_id) == Some(true)
    }

    /// What the surfaces offer, to read.
    #[cfg(all(feature = "conversation", feature = "agent"))]
    pub(crate) fn offers(&self) -> &IssuedActions {
        &self.issued
    }

    /// What the surfaces offer: for [`IssuedActions::take_once`], and for a surface that something else sends.
    pub fn issued(&mut self) -> &mut IssuedActions {
        &mut self.issued
    }

    /// Takes the page to `new`, and records what it offers.
    ///
    /// `old` is what the page shows: built from [`PageRequest::shown`], or what you sent before in this same run,
    /// which every client has then. The page gets what changed. Without `old` it gets a full paint, and so it does
    /// when a change would not do, when it still lacks something that [`add`](Self::add) held back or could not send,
    /// once 256 messages or 50,000 JSON values have come since the last one, and when all that came since would not
    /// fit into one event with it.
    ///
    /// # Errors
    ///
    /// Why `new` cannot be painted: it is not whole, or with all of its data it does not fit into one event of
    /// 1,048,576 bytes, the largest that a page reads. That holds for a small change too: a page that lost the
    /// connection needs all of it. Nothing is recorded then.
    pub fn show(
        &mut self,
        old: Option<&Surface>,
        new: &Surface,
    ) -> Result<SurfaceUpdate, Vec<Problem>> {
        let sent = self.sent.get(new.id());
        let is_lacking = sent.is_some_and(|sent| !sent.is_whole);
        let (creation, changes) = match old.filter(|_| !is_lacking) {
            Some(old) => {
                let (paint, changes) = compare(old, new)?;
                (paint, self.with_typed(old, new, changes))
            }
            None => (new.paint()?, None),
        };
        let creation = json!(creation);
        // It was judged, so what is not reached now was left behind.
        let leaves_out = new.state().is_some_and(SurfaceState::leaves_out);
        let content = content(vec![creation.clone()], leaves_out);
        let (whole, painted) = paint(new.id(), content);
        if painted.bytes > MAX_EVENT {
            return Err(vec![too_large(new.id())]);
        }
        let changes = changes.map(|messages| {
            let messages: Vec<Value> = messages.iter().map(|message| json!(message)).collect();
            (change(new.id(), &messages), messages)
        });
        let before = self.logs.get(new.id()).copied().unwrap_or_default();
        let (event, log) = match changes {
            Some((None, messages)) if self.page_takes(new, &messages) => (None, before),
            Some((Some(event), messages))
                if fits(&event)
                    && before.with(&messages).is_taken()
                    && before.with(&messages).is_kept()
                    && self.page_takes(new, &messages) =>
            {
                (Some(event), before.with(&messages))
            }
            _ => {
                self.repaint(new, &creation)?;
                (Some(whole), painted)
            }
        };
        self.logs.insert(new.id().to_owned(), log);
        if let Some(sent) = self.sent.get_mut(new.id()) {
            sent.shown();
        }
        self.issue(new);
        Ok(SurfaceUpdate(event))
    }

    /// The surface as the page of this request has it, as the `old` of [`show`](Self::show): what the runs of this
    /// thread sent of it, with the data that the page returned in place of what was sent, so that what a person
    /// typed since is in it.
    ///
    /// It comes from this server's own record, and not from a state that is drawn again. So it is right also where
    /// the screen shows data that the thread does not hold, such as rows of a database that somebody else changed.
    ///
    /// It is there for each surface that the page names, and so for every one that it is sure of where the state is
    /// the server's ([`RunEndpoint::state_from_thread`](forma_ag_ui::RunEndpoint::state_from_thread)).
    ///
    /// `None` when the page does not say that it has the surface and all of the thread's last run, or the thread has
    /// no such surface. Then `show` paints in full. **Do that in the same run, for each surface that the page should
    /// have**: a page that reads this run to its end names it with its next request, and is taken to have them all.
    #[must_use]
    pub fn shown(&mut self, request: &PageRequest, surface_id: &str) -> Option<Surface> {
        if !request.has(surface_id) {
            return None;
        }
        self.recall(&request.catalogs);
        let held = self.page.as_ref()?.surface(surface_id)?;
        let returned = request.data.as_ref();
        let returned = returned.and_then(|data| data.surfaces.get(surface_id));
        let returned = returned.map(|data| json!(data));
        let is_beside = request.others.contains(surface_id);
        if is_beside && returned.as_ref().is_some_and(|data| *data != held.data()) {
            self.typed.insert(surface_id.to_owned());
        }
        Surface::recalled(surface_id, held, &request.catalogs, returned)
    }

    /// What makes the thread's copy of a surface the one that the page returned, when it is the surface that the person
    /// used and the two differ. The page has it and is sent nothing: a change would take back what they enter while the
    /// agent answers. So the thread has a few messages more than the page from here on, and both draw the same.
    ///
    /// **It is the page's word on every member of the data**, also on those that the application placed. So call this for a
    /// surface that the screen makes, just before [`show`](Self::show) takes the page from there to the screen, and have the
    /// thread take the two together.
    ///
    /// Where there is no room for that, or this run has written on the surface since, the page is not taken to have the
    /// surface, and is sent all of it.
    #[cfg(feature = "conversation")]
    pub(crate) fn note_returned(
        &mut self,
        request: &mut PageRequest,
        surface_id: &str,
    ) -> Option<ActivityDeltaEvent> {
        request.shown(surface_id)?;
        let returned = json!(request.data.as_ref()?.surfaces.get(surface_id)?);
        self.recall(&request.catalogs);
        let held = self.page.as_ref()?.surface(surface_id)?;
        if held.data() == returned {
            return None;
        }
        let with = |data| Surface::recalled(surface_id, held, &request.catalogs, data);
        let is_written = self.sent.contains_key(surface_id);
        let both = with(None).zip(with(Some(returned)));
        let noted = both.filter(|_| !is_written).and_then(|(kept, typed)| {
            let (_, changes) = compare(&kept, &typed).ok()?;
            let messages: Vec<Value> = changes?.iter().map(|message| json!(message)).collect();
            let log = self.logs.get(surface_id).copied().unwrap_or_default();
            let log = log.with(&messages);
            if !log.is_taken() || !log.is_kept() || !self.page_takes(&typed, &messages) {
                return None;
            }
            self.logs.insert(surface_id.to_owned(), log);
            change(surface_id, &messages)
        });
        if let Some(Event::ActivityDelta(event)) = noted {
            return Some(event);
        }
        request.shows = None;
        None
    }

    /// Whether a field of these surfaces, which are drawn with nothing entered, stands otherwise in the thread because
    /// somebody entered something there (D92). Any other difference is the application's: what it shows from elsewhere has
    /// changed since the last run, and the document has the newer of the two.
    #[cfg(feature = "conversation")]
    pub(crate) fn has_entered<'a>(
        &self,
        thread: &Thread,
        mut drawn: impl Iterator<Item = &'a Surface>,
    ) -> bool {
        drawn.any(|surface| {
            let names = self.entered.get(surface.id());
            let mut activities = thread.activities().filter_map(drawing);
            let messages = activities.find(|(id, _)| *id == surface.id());
            let Some((names, (_, messages))) = names.zip(messages) else {
                return false;
            };
            let mut held = Self::default();
            held.drawn.insert(surface.id().to_owned(), messages.clone());
            held.recall(surface.catalogs());
            let model = surface.model();
            held.data(surface.id()).is_some_and(|held| {
                let is_other = |name: &String| !is_same(held.get(name), model.get(name));
                names.iter().any(is_other)
            })
        })
    }

    /// The data of a surface as the thread's page has it.
    #[cfg(feature = "conversation")]
    fn data(&self, surface_id: &str) -> Option<Value> {
        Some(self.page.as_ref()?.surface(surface_id)?.data())
    }

    /// Whether [`take_returned`](Self::take_returned) has to know what the document of the page brought: of a surface that
    /// no run has brought there yet, the page returned something else than the thread has.
    #[cfg(feature = "conversation")]
    pub(crate) fn needs_document(&mut self, request: &PageRequest) -> bool {
        self.recall(&request.catalogs);
        let mut returned = request.data.iter().flat_map(|data| &data.surfaces);
        returned.any(|(id, data)| {
            let is_held = |held| same(&held, &json!(data));
            request.from_document.contains(id) && !self.data(id).is_some_and(is_held)
        })
    }

    /// Notes for this run which members of the returned data hold what was entered: those that the thread names, and those
    /// that somebody changed on the page. These stand neither as the thread has them nor, in a surface that is still the
    /// document's, as that brought them. Where neither is known, that is each of them. `drawn` are the surfaces with
    /// nothing entered, as a document has them.
    ///
    /// What was entered before the document was loaded is not in it. So there a member that stands as the document brought
    /// it gets what the thread has (3.3).
    #[cfg(feature = "conversation")]
    pub(crate) fn take_returned<'a>(
        &mut self,
        request: &mut PageRequest,
        drawn: impl Iterator<Item = &'a Surface>,
    ) {
        self.recall(&request.catalogs);
        let drawn: BTreeMap<&str, Value> = drawn.map(|it| (it.id(), it.model())).collect();
        for (id, returned) in request.data.iter_mut().flat_map(|data| &mut data.surfaces) {
            let held = self.data(id);
            let drawn = drawn.get(id.as_str());
            let drawn = drawn.filter(|_| request.from_document.contains(id));
            let bases: Vec<&Value> = held.iter().chain(drawn).collect();
            let members = bases.iter().filter_map(|base| base.as_object());
            let names: BTreeSet<&String> = members
                .flat_map(|it| it.keys())
                .chain(returned.keys())
                .collect();
            let is_changed = |name: &&String| {
                let now = returned.get(*name);
                !bases.iter().any(|base| is_same(base.get(name), now))
            };
            let changed = names.into_iter().filter(is_changed);
            let before = self.entered.get(id).into_iter().flatten();
            let entered = changed.chain(before).cloned().collect();
            self.entered_in_run.insert(id.clone(), entered);
            let (Some(held), Some(drawn)) = (&held, drawn) else {
                continue;
            };
            for name in self.entered.get(id).into_iter().flatten() {
                let now = returned.remove(name);
                if let Some(value) = filled(now, drawn.get(name), held.get(name)) {
                    returned.insert(name.clone(), value);
                }
            }
        }
    }

    /// Whether somebody entered what this request has in this member of a surface, now or before.
    #[cfg(feature = "conversation")]
    pub(crate) fn is_entered(&self, surface_id: &str, name: &str) -> bool {
        let names = self.entered_in_run.get(surface_id);
        names.is_some_and(|names| names.contains(name))
    }

    /// Notes for this run the members that the agent set, by surface.
    #[cfg(feature = "conversation")]
    pub(crate) fn note_set(&mut self, set: BTreeMap<String, BTreeSet<String>>) {
        for (id, names) in set {
            self.entered_in_run.entry(id).or_default().extend(names);
        }
    }

    /// Notes for the thread which members of a surface hold what was entered, once the thread has the surface as the screen
    /// made it: of those of this run, the ones that the screen was `given` and has. Says whether that is news.
    ///
    /// What the screen made of them says nothing: it may show a name without the space at its end, or nothing while the
    /// agent works. A field that it left empty stands so in the document too, which then says nothing of it.
    #[cfg(feature = "conversation")]
    pub(crate) fn note_entered(
        &mut self,
        new: &Surface,
        given: Option<&BTreeMap<String, Value>>,
    ) -> bool {
        let before = self.entered.remove(new.id()).unwrap_or_default();
        let model = new.model();
        let names = self.entered_in_run.get(new.id()).into_iter().flatten();
        let is_kept = |name: &&String| {
            let is_given = given.is_some_and(|given| given.contains_key(*name));
            is_given && model.get(name).is_some()
        };
        // Of a surface that does not return its data the next document could say nothing.
        let names = names.filter(|_| new.returns_data()).filter(is_kept);
        let names: BTreeSet<String> = names.cloned().collect();
        let is_news = names != before;
        if !names.is_empty() {
            self.entered.insert(new.id().to_owned(), names);
        }
        is_news
    }

    /// The changes with what a person typed into a surface beside the one that they used, where the screen shows it. The
    /// page has that. The thread does not, and a page that gets the surface from there would show what stood there before.
    fn with_typed(
        &mut self,
        old: &Surface,
        new: &Surface,
        changes: Option<Vec<AgentToRendererMessage>>,
    ) -> Option<Vec<AgentToRendererMessage>> {
        if !self.typed.remove(new.id()) {
            return changes;
        }
        let held = self.page.as_ref()?.surface(new.id())?;
        let kept = Surface::recalled(new.id(), held, new.catalogs(), None)?;
        of_both(old, &kept, new, changes?)
    }

    /// Records what a whole surface offers.
    fn issue(&mut self, new: &Surface) {
        self.issued.issue(new);
        self.writing.remove(new.id());
        #[cfg(feature = "conversation")]
        self.before.remove(new.id());
        // What a thread keeps of a surface goes when its offers do.
        let issued = &self.issued;
        let is_kept = |id: &String| issued.sends_data_model(id).is_some();
        self.changes.retain(|id, _| is_kept(id));
        self.writing.retain(is_kept);
        self.entered.retain(|id, _| is_kept(id));
    }

    /// Writes `new` as HTML for the first response of a page, and records what it offers, as
    /// [`show`](Self::show) does for a full paint. With the feature `ssr`.
    ///
    /// The block beside the HTML names the activity of the paint, so the page can tell its bridge that it shows it.
    /// `shows` is the state of the run that the surface was drawn from, as the page is to send it back with its
    /// first request. A server that keeps the state to itself gives none.
    ///
    /// **Keep it before you answer**, as with any other change: a press on a served button is taken only from a
    /// thread that has recorded it. A page that is loaded again offers what it did. Then the thread is as it was, and
    /// there is nothing to save. While a run is open, do not save the thread from outside: the run could then not
    /// save its end, and what it did would be lost. [`Thread::is_cut`] says that one may be open.
    ///
    /// **A served surface is not in [`page`](Self::page)**, which has what the runs of the thread sent. Before a model
    /// changes a surface that a page was served, send it in that run: `show(None, &surface)`, keep, send, and only
    /// then take `page`.
    ///
    /// A drawing takes up to some 0.3 s of the processor in an optimized build, and does not yield. A server whose
    /// surfaces hold what others wrote, an agent or any visitor, serves them on a thread for such work
    /// (`tokio::task::spawn_blocking`), a few at a time.
    ///
    /// # Errors
    ///
    /// Why nothing was written: see [`RenderError`](crate::ssr::RenderError). Then nothing is recorded either.
    #[cfg(feature = "ssr")]
    pub fn serve(
        &mut self,
        new: &Surface,
        shows: Option<&Value>,
        views: &[crate::ssr::Views],
        page: &crate::ssr::Page,
    ) -> Result<crate::ssr::SurfaceHtml, crate::ssr::RenderError> {
        let html = crate::ssr::written(new, views, page, Some(&activity_id(new.id())), shows)?;
        // The paint itself stands in the block, which holds more than the event would and has the same cap. So only
        // what it offers is recorded: the thread's activity has its paint and its changes, as before.
        self.issue(new);
        Ok(html)
    }

    /// The page as this thread was shown it, for whoever writes the messages of a surface itself and has to
    /// check them against it: a model through `agent::ModelKit`, or another agent. It is a copy. What it takes
    /// goes out through [`add`](Self::add).
    ///
    /// **It holds what the runs of this thread sent, this one included, and not what [`serve`](Self::serve) wrote into a
    /// document.** A served surface that no run has sent is not there, and one that a run sent earlier is there as
    /// that run left it. So before a model changes a served surface, send it: `show(None, &surface)`, keep, send,
    /// and then take the page.
    ///
    /// `catalogs` are those of [`PageRequest::catalogs`]. A thread that was shown nothing has an empty page.
    #[must_use]
    pub fn page(&mut self, catalogs: &[Arc<Catalog>]) -> Validator {
        self.recall(catalogs);
        let empty = || Validator::new(catalogs.to_vec(), ValidationConfig::outgoing());
        self.page.get_or_insert_with(empty).clone()
    }

    /// Sends the next messages of a surface that is written while the run is open, such as those that
    /// `agent::Stream::next` gives. `page` is a validator that took them: [`page`](Self::page), after these
    /// messages and all before them.
    ///
    /// The first time in a run the page gets the surface in full, as `page` holds it, unless it asked for the
    /// changes of this surface. After that it gets the messages as a change. In place of a change it gets the
    /// surface in full once more when the messages create it or the page has no room for a change (2.4), and a
    /// removal when the messages deleted the surface.
    ///
    /// A page has no room for any change of a surface of about 100,000 JSON values. Such a one does not go out in
    /// full for each message. It waits until 256 messages have come, then 512 and so on, or as many values as it
    /// had, and [`written`](Self::written) gives what is left.
    ///
    /// **Nothing on the surface can be used until [`written`](Self::written).** This takes back what it offered,
    /// because the label of a button may be the new one while its action is still the old one. A run that is
    /// dropped never gets to `written`, and its surface is then among [`unwritten`](Self::unwritten).
    ///
    /// A `createSurface` among the messages is taken at its word on `sendDataModel`. So hold what a model or
    /// another agent wrote to what it may say first, as `agent::ModelKit` does.
    ///
    /// A page reports a component that nothing names as a mistake. When a surface that was there before goes out in full,
    /// it does not: an update may have left the component behind. [`Validator::complete`] on your own copy finds both.
    ///
    /// # Errors
    ///
    /// When the surface has to go out in full and does not fit into one event, as for [`show`](Self::show). The
    /// page then lacks these messages, and the next call paints in full. When that does not fit either, a later one
    /// tries again: after two messages more, after four, and so on. A [`show`](Self::show) of a surface that fits ends
    /// that. Until one fits, the surface stays among the
    /// [`unwritten`](Self::unwritten) and offers nothing, also after `written`.
    pub fn add(
        &mut self,
        request: &PageRequest,
        page: &Validator,
        surface_id: &str,
        messages: &[Value],
    ) -> Result<SurfaceUpdate, Vec<Problem>> {
        let creates = messages
            .iter()
            .any(|message| message.get("createSurface").is_some());
        #[cfg(feature = "conversation")]
        self.remember(request, surface_id);
        #[cfg(all(feature = "conversation", feature = "agent"))]
        let wrote = self.wrote_until(request, surface_id, messages);
        if let Some(own) = &mut self.page {
            // What `page` took, this copy takes too.
            messages.iter().for_each(|message| drop(own.check(message)));
        }
        let Some(surface) = page.surface(surface_id) else {
            return Ok(self.remove(surface_id));
        };
        self.issued
            .offer_nothing(surface_id, surface.sends_data_model());
        #[cfg(all(feature = "conversation", feature = "agent"))]
        {
            self.issued.note(surface_id, wrote);
            if ids_in(messages).any(|id| Writes::may_be_by(surface, id)) {
                self.read.entry(surface_id.to_owned()).or_default();
            }
        }
        self.writing.insert(surface_id.to_owned());
        let before = self.sent.get(surface_id).copied();
        let mut sent = before.unwrap_or(Sent {
            is_whole: request.has(surface_id),
            ..Sent::default()
        });
        sent.messages += messages.len();
        sent.values += count(messages);
        let changes = self.changes.get(surface_id).copied().unwrap_or_default() + messages.len();
        self.changes.insert(surface_id.to_owned(), changes);
        let log = self.logs.get(surface_id).copied().unwrap_or_default();
        let log = log.with(messages);
        // A surface that is created goes out in full: no change can create one that a page may still have (2.3).
        let is_change = sent.is_whole && !creates;
        if is_change && changes <= MAX_CHANGES && log.is_taken() {
            let event = change(surface_id, messages);
            if event.as_ref().is_none_or(fits) {
                self.sent.insert(surface_id.to_owned(), sent);
                self.logs.insert(surface_id.to_owned(), log);
                return Ok(SurfaceUpdate(event));
            }
        }
        sent.is_whole = false;
        self.sent.insert(surface_id.to_owned(), sent);
        if before.is_some() && !creates && !sent.may_paint() {
            return if sent.does_not_fit() {
                Err(vec![too_large(surface_id)])
            } else {
                Ok(SurfaceUpdate(None))
            };
        }
        // What a creation brings is all new, so there the page may say that nothing names it.
        let leaves_out = !creates && surface.leaves_out();
        let whole = self.whole(surface_id, surface, leaves_out);
        if let (Err(_), Some(sent)) = (&whole, self.sent.get_mut(surface_id)) {
            sent.refused();
        }
        whole
    }

    /// The surface in full, as a validator holds it. `leaves_out`: an update left something behind in it.
    fn whole(
        &mut self,
        surface_id: &str,
        surface: &SurfaceState,
        leaves_out: bool,
    ) -> Result<SurfaceUpdate, Vec<Problem>> {
        let creation = creation(surface_id, surface);
        let values = count([&creation]);
        let (whole, log) = paint(surface_id, content(vec![creation], leaves_out));
        if log.bytes > MAX_EVENT {
            return Err(vec![too_large(surface_id)]);
        }
        let sent = self.sent.entry(surface_id.to_owned()).or_default();
        sent.painted(values);
        self.logs.insert(surface_id.to_owned(), log);
        self.changes.remove(surface_id);
        Ok(SurfaceUpdate(Some(whole)))
    }

    /// A surface that went out through [`add`](Self::add) is written to its end: the drawing is over, with its
    /// screen or with an error that took the page back. Records what the surface offers now, and gives what the page
    /// still lacks of it. That is all of it once more when the thread could not keep what the page was sent. Keep, and
    /// then send that.
    ///
    /// # Errors
    ///
    /// When there is something to send, and the surface does not fit into one event. It then stays among the
    /// [`unwritten`](Self::unwritten) and offers nothing.
    pub fn written(
        &mut self,
        page: &Validator,
        surface_id: &str,
    ) -> Result<SurfaceUpdate, Vec<Problem>> {
        let mut last = SurfaceUpdate(None);
        if let Some(surface) = page.surface(surface_id) {
            let lacks = self.sent.get(surface_id).is_some_and(|it| !it.is_whole);
            // Only here, and not for each message: a page can go on with a long log, and a full paint can be as long.
            let has_grown = self.changes.contains_key(surface_id);
            let is_kept = self.logs.get(surface_id).is_none_or(|log| log.is_kept());
            if lacks || (has_grown && !is_kept) {
                last = self.whole(surface_id, surface, surface.leaves_out())?;
            }
            let returns = surface.sends_data_model();
            self.issued.issue_state(surface_id, surface, returns);
        }
        self.writing.remove(surface_id);
        #[cfg(feature = "conversation")]
        self.before.remove(surface_id);
        #[cfg(all(feature = "conversation", feature = "agent"))]
        self.read.remove(surface_id);
        Ok(last)
    }

    /// What the application's own components may have written on a surface, when `messages` are about to take one of them
    /// away: a person uses the page while it is written too. [`written`](Self::written) reads only what stands at the
    /// end. It read what stood before this run too, but not on a surface that an earlier run left half written.
    #[cfg(all(feature = "conversation", feature = "agent"))]
    fn wrote_until(
        &mut self,
        request: &PageRequest,
        surface_id: &str,
        messages: &[Value],
    ) -> Wrote {
        let page = self.page.as_ref();
        let Some(state) = page.and_then(|page| page.surface(surface_id)) else {
            return Wrote::default();
        };
        let anywhere = |anywhere| Wrote {
            anywhere,
            ..Wrote::default()
        };
        let Some(known) = self.issued.wrote(surface_id) else {
            // An older release drew it, or its offers went with those of very many others. Nobody can say what stood on
            // it, but on a page without a catalog of the application's nothing could write.
            let mut catalogs = request.catalogs.iter();
            return anywhere(catalogs.any(|catalog| !is_known_catalog(catalog.id())));
        };
        // The first part that this run sends of a surface that an earlier one left half written.
        let is_half = self.writing.contains(surface_id) && !self.sent.contains_key(surface_id);
        if is_half && state.component_ids().any(|id| Writes::may_be_by(state, id)) {
            self.read.entry(surface_id.to_owned()).or_default();
        }
        // No message deletes a component, and none goes from its place unless one that is there is sent again.
        let may_go = ids_in(messages).any(|id| state.component(id).is_some());
        let may_write = known.is_any() || self.read.contains_key(surface_id);
        if !may_go || !may_write || known.anywhere {
            return Wrote::default();
        }
        // To read all of it for each part would make the work of one answer the square of its size.
        let read = self.read.entry(surface_id.to_owned()).or_default();
        *read += state.component_ids().count();
        if *read > MAX_READ {
            return anywhere(true);
        }
        Writes::of(state, &mut Ways::new()).wrote()
    }

    /// Notes what a surface is, the first time that this run writes to it.
    #[cfg(feature = "conversation")]
    fn remember(&mut self, request: &PageRequest, surface_id: &str) {
        if self.before.contains_key(surface_id) {
            return;
        }
        self.recall(&request.catalogs);
        let page = self.page.as_ref();
        let before = Before {
            state: page.and_then(|page| page.surface(surface_id)).cloned(),
            offers: self.issued.surface(surface_id).cloned(),
            is_half: self.writing.contains(surface_id),
        };
        self.before.insert(surface_id.to_owned(), before);
    }

    /// Takes the page back to what the surfaces were that this run began to write, when it may send no more of them
    /// ([`SequenceError::RunTooLarge`](forma_ag_ui::SequenceError::RunTooLarge)). What they offered then is offered
    /// again. One that does not arrive, or that an earlier run had left half written, stays among the
    /// [`unwritten`](Self::unwritten).
    #[cfg(feature = "conversation")]
    pub(crate) async fn take_back<S: Sink>(&mut self, run: &mut Run<S>) {
        for (surface_id, before) in std::mem::take(&mut self.before) {
            let mut back = self.clone();
            let update = match (&before.state, before.offers) {
                (Some(state), Some(offers)) => {
                    back.issued.put_back(&surface_id, offers);
                    if !before.is_half {
                        back.writing.remove(&surface_id);
                    }
                    back.whole(&surface_id, state, state.leaves_out())
                }
                _ => Ok(back.remove(&surface_id)),
            };
            let Ok(update) = update else { continue };
            // Kept first, as every change is. A thread that is saved here has the end of this run too.
            back.keep(run);
            if update.send(run).await.is_ok() {
                *self = back;
            } else {
                self.keep(run);
            }
        }
    }

    /// The surfaces that were never written to their end: a run was stopped, or lost, in the middle. A page may
    /// show half a screen of each, on which nothing can be used. [`remove`](Self::remove) them at the start of
    /// the next run, or write them again.
    #[must_use]
    pub fn unwritten(&self) -> Vec<String> {
        self.writing.iter().cloned().collect()
    }

    /// Takes a surface off the page. Nothing on it can be used any more.
    ///
    /// The page may lose the run that says so. [`remove_again`](Self::remove_again) says it once more.
    pub fn remove(&mut self, surface_id: &str) -> SurfaceUpdate {
        self.issued.withdraw(surface_id);
        self.changes.remove(surface_id);
        self.writing.remove(surface_id);
        self.entered.remove(surface_id);
        #[cfg(feature = "conversation")]
        self.before.remove(surface_id);
        #[cfg(all(feature = "conversation", feature = "agent"))]
        self.read.remove(surface_id);
        self.sent.remove(surface_id);
        self.drawn.remove(surface_id);
        self.logs.remove(surface_id);
        if let Some(page) = &mut self.page {
            // To delete what is not there does nothing.
            let _ = page.check(&deletion(surface_id));
        }
        self.removed.retain(|id| id != surface_id);
        if self.removed.len() >= MAX_SURFACES {
            // A page has no more surfaces than this.
            self.removed.remove(0);
        }
        self.removed.push(surface_id.to_owned());
        SurfaceUpdate(Some(removal(surface_id)))
    }

    /// Takes away again what [`remove`](Self::remove) took, as long as the page may have lost it. Send these at
    /// the start of each run. There are none for a page that says that it has all of the thread's last run. A page that
    /// does not may be a second tab, which still has what another one saw leave long ago.
    ///
    /// A full paint does not do this: it is of the surfaces that are there. A client that is not Forma's never
    /// says what it has, so it gets the last 32 removals with every run. They change nothing on a page that has
    /// had them. One that already holds 32 other surfaces has no room for what a removal makes and deletes, so it
    /// reports each once. The full paints of the same run settle the doubt that this leaves.
    #[must_use = "the page has nothing of it until it is sent"]
    pub fn remove_again(&mut self, page: &PageRequest) -> Vec<SurfaceUpdate> {
        if page.is_whole {
            self.removed.clear();
        } else {
            let removed = &self.removed;
            let mut gone = std::mem::take(&mut self.gone);
            gone.retain(|id| !removed.contains(id));
            gone.append(&mut self.removed);
            // A page has no more surfaces than this.
            self.removed = gone.split_off(gone.len().saturating_sub(MAX_SURFACES));
        }
        // One that was drawn again since is there.
        let issued = &self.issued;
        self.removed
            .retain(|id| issued.sends_data_model(id).is_none());
        let again = self.removed.iter().map(|id| removal(id));
        again.map(|event| SurfaceUpdate(Some(event))).collect()
    }

    /// Whether a removal of this surface has gone out, now or again with [`remove_again`](Self::remove_again).
    #[cfg(feature = "conversation")]
    pub(crate) fn is_removed(&self, surface_id: &str) -> bool {
        self.removed.iter().any(|id| id == surface_id)
    }

    /// The surfaces of the thread that are not `made` by its screen, such as one that a model wrote, as the runs before
    /// this one left them: for a page that does not have the thread's last run. Nothing else says that it lacks them.
    ///
    /// Each says that it is only restated. A page that has the surface as it is here then keeps what a person typed into
    /// it. The data that the page returned is not put in here: such a page may have an older copy, and its data would
    /// be written over what another run has drawn since.
    #[cfg(feature = "conversation")]
    pub(crate) fn others(&self, input: &TrustedInput, made: &[String]) -> Vec<SurfaceUpdate> {
        let others = input.activities().iter().filter(|activity| {
            let id = activity.id.strip_prefix(ACTIVITY);
            let id = id.and_then(|id| id.strip_prefix('-'));
            // One that was taken away offers nothing, and what this run wrote of one has gone out in full.
            id.is_some_and(|id| {
                self.issued.sends_data_model(id).is_some()
                    && !self.sent.contains_key(id)
                    && !made.iter().any(|made| made == id)
            })
        });
        others
            .map(|activity| {
                SurfaceUpdate(Some(Event::ActivitySnapshot(ActivitySnapshotEvent {
                    message_id: activity.id.clone(),
                    activity_type: ACTIVITY.to_owned(),
                    content: activity.content.clone(),
                    replace: Some(true),
                    metadata: Some(BTreeMap::from([(
                        FORMA.to_owned(),
                        json!({ RESTATED: { "version": VERSION } }),
                    )])),
                    ..Default::default()
                })))
            })
            .collect()
    }

    /// Whether the page takes these messages, as far as this server knows it, and there is room for them. The
    /// differ does not know what earlier surfaces left there.
    fn page_takes(&mut self, new: &Surface, messages: &[Value]) -> bool {
        let changes = self.changes.get(new.id()).copied().unwrap_or_default() + messages.len();
        if changes > MAX_CHANGES {
            return false;
        }
        self.recall(new.catalogs());
        let takes = self.page.as_mut().is_none_or(|page| {
            let mut messages = messages.iter();
            messages.all(|message| page.check(message).is_ok()) && page.complete(new.id()).is_ok()
        });
        if takes && changes > 0 {
            self.changes.insert(new.id().to_owned(), changes);
        }
        takes
    }

    /// Makes the page of what drew it. A surface that this server would not send any more is not on it, so the next
    /// change of it is a full paint.
    fn recall(&mut self, catalogs: &[Arc<Catalog>]) {
        let drawn = std::mem::take(&mut self.drawn);
        if self.page.is_some() || drawn.is_empty() {
            return;
        }
        let mut page = Validator::new(catalogs.to_vec(), ValidationConfig::outgoing());
        for (surface_id, messages) in drawn {
            if !messages.iter().all(|message| page.check(message).is_ok()) {
                let _ = page.check(&deletion(&surface_id));
            }
            // It was sent and judged by the runs before. What an update left behind in it is no mistake of a change now.
            let _ = page.complete(&surface_id);
        }
        self.page = Some(page);
    }

    /// The page drops the surface it has and makes the new one.
    fn repaint(&mut self, new: &Surface, creation: &Value) -> Result<(), Vec<Problem>> {
        self.recall(new.catalogs());
        let gone = deletion(new.id());
        let known = self.page.as_mut().is_some_and(|page| {
            let _ = page.check(&gone);
            page.check(creation).is_ok()
        });
        if !known {
            // The first paint. Or a page with other catalogs, or with no room left: it was loaded again.
            let mut page = Validator::new(new.catalogs().to_vec(), ValidationConfig::outgoing());
            page.check(creation)?;
            self.page = Some(page);
        }
        // `new` is judged, so what it leaves out was left behind, and the next change is not to be blamed for it.
        if let Some(page) = &mut self.page {
            let _ = page.complete(new.id());
        }
        self.changes.remove(new.id());
        Ok(())
    }
}

/// What takes the page to a surface.
#[derive(Debug, Clone, PartialEq)]
#[must_use = "the page has nothing of it until it is sent"]
pub struct SurfaceUpdate(Option<Event>);

impl SurfaceUpdate {
    /// The event, or `None` when the page shows the surface already.
    #[must_use]
    pub fn event(&self) -> Option<&Event> {
        self.0.as_ref()
    }

    /// Sends it, if there is anything to send.
    ///
    /// # Errors
    ///
    /// When the run does not take the event.
    pub async fn send<S: Sink>(self, run: &mut Run<S>) -> Result<(), RunError<S::Error>> {
        let Some(event) = self.0 else {
            return Ok(());
        };
        if let Event::ActivityDelta(change) = &event {
            // The page has the activity from an earlier run, which this one cannot know. To add to the end of a
            // list, the run needs no more of its content than the list.
            let content = BTreeMap::from([(OPERATIONS.to_owned(), json!([]))]);
            run.continue_activity(&change.message_id, content);
        }
        run.emit(event).await
    }
}

/// The ids of the components that these messages bring.
#[cfg(all(feature = "conversation", feature = "agent"))]
fn ids_in(messages: &[Value]) -> impl Iterator<Item = &str> {
    let bodies = messages.iter().filter_map(|message| {
        let creation = message.get("createSurface");
        creation.or_else(|| message.get("updateComponents"))
    });
    let components = bodies.filter_map(|body| body.get("components")?.as_array());
    components
        .flatten()
        .filter_map(|component| component.get("id")?.as_str())
}

fn activity_id(surface_id: &str) -> String {
    format!("{ACTIVITY}-{surface_id}")
}

fn deletion(surface_id: &str) -> Value {
    message("deleteSurface", json!({ "surfaceId": surface_id }))
}

/// A snapshot draws its surface in a page that never had it, so this one makes it first (5).
/// A page that is full refuses that part and reports it (2.7).
fn removal(surface_id: &str) -> Event {
    let creation = message("createSurface", json!({ "surfaceId": surface_id }));
    let messages = vec![creation, deletion(surface_id)];
    paint(surface_id, content(messages, false)).0
}

/// The surface that an activity draws, and its messages, when it draws one.
fn drawing(activity: &ActivityMessage) -> Option<(&str, &Vec<Value>)> {
    let surface_id = activity.id.strip_prefix(ACTIVITY)?.strip_prefix('-')?;
    let messages = activity.content.get(OPERATIONS)?.as_array()?;
    Some((surface_id, messages))
}

/// Whether two members are the same, or neither is there.
#[cfg(feature = "conversation")]
fn is_same(one: Option<&Value>, other: Option<&Value>) -> bool {
    match (one, other) {
        (Some(one), Some(other)) => same(one, other),
        (one, other) => one.is_none() && other.is_none(),
    }
}

/// What a page returned, with what the thread has in each place that the page has as its document brought it.
#[cfg(feature = "conversation")]
fn filled(returned: Option<Value>, drawn: Option<&Value>, held: Option<&Value>) -> Option<Value> {
    if is_same(returned.as_ref(), drawn) {
        return held.cloned();
    }
    match (returned, drawn, held) {
        (
            Some(Value::Object(mut returned)),
            Some(Value::Object(drawn)),
            Some(Value::Object(held)),
        ) => {
            for (name, held) in held {
                let now = returned.remove(name);
                if let Some(value) = filled(now, drawn.get(name), Some(held)) {
                    returned.insert(name.clone(), value);
                }
            }
            Some(Value::Object(returned))
        }
        (returned, ..) => returned,
    }
}

/// What an activity holds after a full paint (2.1, 2.3).
fn content(messages: Vec<Value>, leaves_out: bool) -> BTreeMap<String, Value> {
    let mut content = BTreeMap::from([(OPERATIONS.to_owned(), Value::Array(messages))]);
    if leaves_out {
        content.insert(LEFT_BEHIND.to_owned(), json!(true));
    }
    content
}

/// A full paint (2.3), and how full it makes the activity.
fn paint(surface_id: &str, content: BTreeMap<String, Value>) -> (Event, Log) {
    // The content itself is a value too.
    let values = (1 + count(content.values())).saturating_sub(MAX_CHANGED_VALUES);
    let event = Event::ActivitySnapshot(ActivitySnapshotEvent {
        message_id: activity_id(surface_id),
        activity_type: ACTIVITY.to_owned(),
        content,
        replace: Some(true),
        ..Default::default()
    });
    let bytes = size(&event);
    (event, Log { values, bytes })
}

/// Why a surface that has to go out in full does not.
fn too_large(surface_id: &str) -> Problem {
    Problem {
        code: ErrorCode::ValidationFailed,
        surface_id: surface_id.to_owned(),
        component_id: None,
        path: String::new(),
        message: format!("Must fit into one event of {MAX_EVENT} bytes with all of its data, because a page reads no larger one"),
    }
}

/// Whether a surface was refused for its size alone.
#[cfg(feature = "conversation")]
pub(crate) fn is_too_large(problems: &[Problem]) -> bool {
    let [problem] = problems else { return false };
    *problem == too_large(&problem.surface_id)
}

/// Whether a page reads an event of this size.
fn fits(event: &Event) -> bool {
    size(event) <= MAX_EVENT
}

/// The bytes of an event as it is sent. One that nests too deep has no frame, and the run says so when it is sent.
fn size(event: &Event) -> usize {
    frame(event).map_or(0, |frame| frame.len())
}

/// How many JSON values these messages are made of, as a page counts them.
fn count<'a>(messages: impl IntoIterator<Item = &'a Value>) -> usize {
    messages.into_iter().map(count_values).sum()
}

/// Only what changed (2.4).
fn change(surface_id: &str, messages: &[Value]) -> Option<Event> {
    let add = |message: &Value| {
        JsonPatchOperation::Add(AddOperation {
            path: format!("/{OPERATIONS}/-"),
            value: message.clone(),
            ..Default::default()
        })
    };
    (!messages.is_empty()).then(|| {
        Event::ActivityDelta(ActivityDeltaEvent {
            message_id: activity_id(surface_id),
            activity_type: ACTIVITY.to_owned(),
            patch: messages.iter().map(add).collect(),
            ..Default::default()
        })
    })
}

#[cfg(all(test, feature = "conversation", feature = "agent"))]
mod tests {
    use super::*;
    use crate::conversation::reads::tests::{basic, own, OWN};

    /// A surface that is written part by part, as a model writes it.
    struct Written {
        request: PageRequest,
        page: Validator,
        surfaces: PageSurfaces,
    }

    impl Written {
        fn new() -> Self {
            let catalogs = vec![basic(), own()];
            let request = PageRequest {
                catalogs: catalogs.clone(),
                asks: Asks::Question,
                data: None,
                errors: Vec::new(),
                ignored: Vec::new(),
                shows: None,
                others: BTreeSet::new(),
                is_whole: true,
                refused_on: None,
                names_catalogs: true,
                from_document: BTreeSet::new(),
                other_release: None,
                offered: Vec::new(),
            };
            let mut surfaces = PageSurfaces::default();
            Self {
                request,
                page: surfaces.page(&catalogs),
                surfaces,
            }
        }

        /// The run ends here, and the next one has what the thread kept and what its page shows.
        fn next_run(&mut self) {
            let state = self.page.surface("answer").expect("the surface");
            let drawn = vec![json!(creation("answer", state))];
            self.surfaces = serde_json::from_value(json!(self.surfaces)).expect("it reads");
            self.surfaces.drawn.insert("answer".to_owned(), drawn);
        }

        fn part(&mut self, kind: &str, mut body: Value) {
            body["surfaceId"] = json!("answer");
            let messages = [message(kind, body)];
            self.page.check(&messages[0]).expect("a part");
            let sent = self
                .surfaces
                .add(&self.request, &self.page, "answer", &messages);
            drop(sent.expect("it fits"));
        }

        fn creates(&mut self, components: Value) {
            let body = json!({ "catalogId": basic().id(), "components": components });
            self.part("createSurface", body);
        }

        fn updates(&mut self, components: Value) {
            self.part("updateComponents", json!({ "components": components }));
        }

        /// What a thread would keep of it.
        fn wrote(&self) -> Value {
            json!(self.surfaces)["issued"]["surfaces"]["answer"]["wrote"].clone()
        }

        fn ends(&mut self) {
            let last = self.surfaces.written(&self.page, "answer");
            drop(last.expect("it fits"));
        }
    }

    fn pick(path: &str) -> Value {
        json!({ "id": "pick", "component": "Pick", "@catalogId": OWN, "value": { "@path": path } })
    }

    fn text(id: &str) -> Value {
        json!({ "id": id, "component": "Text", "text": "Thank you" })
    }

    fn column(children: &[&str]) -> Value {
        json!({ "id": "root", "component": "Column", "children": children })
    }

    #[test]
    fn what_stands_as_the_document_brought_it_is_taken_from_the_thread_and_what_was_entered_since_is_not(
    ) {
        let drawn =
            json!({ "a": "", "form": { "name": "", "age": 5, "kinds": [] }, "gone": "", "new": 1 });
        let held = json!({ "a": "Ada", "form": { "name": "Bob", "age": 7, "kinds": ["x"], "more": true }, "gone": "was", "typed": "only there" });
        // As the document has it: a browser writes 5.0 as 5.
        let same = json!({ "a": "", "form": { "name": "", "age": 5.0, "kinds": [] }, "gone": "", "new": 1 });
        let filled = |returned: Value, drawn: &Value| {
            filled(Some(returned), Some(drawn), Some(&held)).expect("a value")
        };
        assert_eq!(filled(same, &drawn), held);
        // One field of a form, a list, and a member that is not there any more.
        let entered =
            json!({ "a": "", "form": { "name": "Cleo", "age": 5, "kinds": ["y"] }, "new": 1 });
        let expected = json!({
            "a": "Ada", "form": { "name": "Cleo", "age": 7, "kinds": ["y"], "more": true }, "new": 1, "typed": "only there",
        });
        assert_eq!(filled(entered, &drawn), expected);
        // Of another kind than the thread has.
        assert_eq!(filled(json!("x"), &drawn), json!("x"));
        assert_eq!(filled(json!({ "a": 1 }), &json!(null)), json!({ "a": 1 }));
    }

    #[test]
    fn a_component_that_goes_while_the_surface_is_written_is_read_before_it_goes() {
        // It is drawn, and another one takes its place, or its parent leaves it behind.
        for goes in [text("pick"), column(&["label"])] {
            let mut written = Written::new();
            written.creates(json!([column(&["pick", "label"]), pick("/selected")]));
            assert_eq!(written.wrote(), json!({}));
            written.updates(json!([goes]));
            assert_eq!(written.wrote(), json!({ "members": ["selected"] }));
            written.updates(json!([text("label")]));
            written.ends();
            assert_eq!(written.wrote(), json!({ "members": ["selected"] }));
        }
        // It arrives before what draws it, in the rows of a list, and other parts are sent again in between.
        let mut written = Written::new();
        written.creates(json!([pick("name"), text("label")]));
        written.updates(json!([text("label")]));
        let rows = json!({ "componentId": "pick", "path": "/mine/rows" });
        written.updates(json!([{ "id": "list", "component": "List", "children": rows }]));
        written.updates(json!([text("label")]));
        written.updates(json!([column(&["list", "label"])]));
        assert_eq!(written.wrote(), json!({}));
        written.updates(json!([text("pick")]));
        assert_eq!(written.wrote(), json!({ "members": ["mine"] }));
        // Its list goes to other rows while it stays as it is.
        let list = |path: &str| json!({ "id": "list", "component": "List", "children": { "componentId": "pick", "path": path } });
        let mut written = Written::new();
        written.creates(json!([
            column(&["list", "label"]),
            list("/mine/rows"),
            pick("name"),
            text("label")
        ]));
        written.updates(json!([text("label")]));
        written.updates(json!([list("/other/rows")]));
        written.updates(json!([text("pick")]));
        assert_eq!(written.wrote(), json!({ "members": ["mine", "other"] }));
    }

    #[test]
    fn a_surface_is_read_so_often_while_it_is_written_and_past_that_anything_may_be_written() {
        for (own, count, expected) in [
            (false, 400, json!({})),
            (true, 200, json!({ "members": ["selected"] })),
            (true, 400, json!({ "anywhere": true })),
        ] {
            let ids: Vec<String> = (0..count).map(|at| format!("t{at}")).collect();
            let mut children: Vec<&str> = ids.iter().map(String::as_str).collect();
            children.push("pick");
            let mut components: Vec<Value> = ids.iter().map(|id| text(id)).collect();
            components.push(column(&children));
            components.push(if own { pick("/selected") } else { text("pick") });
            let mut written = Written::new();
            written.creates(json!(components));
            for id in &ids {
                written.updates(json!([text(id)]));
            }
            written.ends();
            assert_eq!(written.wrote(), expected, "{count}");
        }
    }

    /// A surface whose run ended before it was written to its end, with a component that writes and without one.
    fn half(own: bool) -> Written {
        let mut written = Written::new();
        let other = if own { pick("/selected") } else { text("pick") };
        written.creates(json!([column(&["pick", "label"]), other]));
        assert_eq!(written.wrote(), json!({}));
        written.next_run();
        assert_eq!(written.surfaces.unwritten(), ["answer"]);
        written
    }

    #[test]
    fn a_component_that_an_earlier_run_left_on_a_half_surface_is_read_before_it_goes() {
        for (own, expected) in [
            (true, json!({ "members": ["selected"] })),
            (false, json!({})),
        ] {
            // With the first part of the run, or after a part that takes nothing away.
            for parts_before in [0, 1] {
                let mut written = half(own);
                for _ in 0..parts_before {
                    written.updates(json!([text("label")]));
                }
                written.updates(json!([text("pick")]));
                written.ends();
                assert_eq!(written.wrote(), expected, "{parts_before} before");
            }
        }
        // One that nothing of the application's stands on is not read for each part.
        let mut written = half(false);
        let ids: Vec<String> = (0..400).map(|at| format!("t{at}")).collect();
        let many: Vec<Value> = ids.iter().map(|id| text(id)).collect();
        written.updates(json!(many));
        for id in &ids {
            written.updates(json!([text(id)]));
        }
        written.ends();
        assert_eq!(written.wrote(), json!({}));
    }

    #[tokio::test]
    async fn a_half_surface_that_a_full_run_goes_back_to_is_still_a_half_one() {
        let mut written = half(true);
        written.updates(json!([text("label")]));
        let ids = forma_ag_ui::RunIds::new("t1", "r2");
        let run = Run::start(Vec::new(), ids, &[], None).await;
        let mut run = run.expect("a run");
        written.surfaces.take_back(&mut run).await;
        assert_eq!(written.surfaces.unwritten(), ["answer"]);
        // So the run after it reads what stands there before it goes.
        written.next_run();
        written.updates(json!([text("pick")]));
        written.ends();
        assert_eq!(written.wrote(), json!({ "members": ["selected"] }));
        // One that was written to its end is whole again.
        written.next_run();
        written.updates(json!([text("label")]));
        written.surfaces.take_back(&mut run).await;
        assert_eq!(written.surfaces.unwritten(), Vec::<String>::new());
    }

    #[test]
    fn what_was_written_on_a_surface_stays_known_until_the_surface_is_removed() {
        let mut written = Written::new();
        written.creates(json!([column(&["pick"]), pick("/selected")]));
        written.ends();
        let known = json!({ "members": ["selected"] });
        assert_eq!(written.wrote(), known);
        // The run may send no more, and what the surface offered before is offered again.
        let before = written.surfaces.issued.surface("answer").cloned().unwrap();
        written.updates(json!([pick("/other")]));
        written.updates(json!([text("pick")]));
        let both = json!({ "members": ["other", "selected"] });
        assert_eq!(written.wrote(), both);
        written.surfaces.issued.put_back("answer", before);
        assert_eq!(written.wrote(), both);
        // Its offers go with those of very many others. Then nobody can say what stood on it.
        for n in 0..64 {
            let id = format!("other-{n}");
            written.surfaces.issued.offer_nothing(&id, false);
        }
        assert_eq!(written.wrote(), Value::Null);
        written.updates(json!([text("pick")]));
        assert_eq!(written.wrote(), json!({ "anywhere": true }));
        // With the surface its data goes, and the next of this id is a new one.
        drop(written.surfaces.remove("answer"));
        written.part("deleteSurface", json!({}));
        written.creates(json!([column(&["label"]), text("label")]));
        written.ends();
        assert_eq!(written.wrote(), json!({}));
    }
}
