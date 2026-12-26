//! A conversation with an agent, held on the server. With the feature `conversation`. The page's half is
//! `conversation` of `@getforma/a2ui/conversation`.
//!
//! An application implements [`Conversation`] with what only it knows: who somebody is, what a thread remembers,
//! its screen, and what its agent does. [`Conversations`] is made of that once, before the server listens. It gives
//! the route of the agent, and one call for the page's own handler: [`serve`](Conversations::serve).
//!
//! **The state is the server's.** It is loaded from the thread, [`reply`](Conversation::reply) changes it, and
//! [`Turn::show`] saves it and sends its screen. What a page sends as state is not read. So a press in an older tab
//! acts on the state as it is, and nobody's list is saved for somebody else.
//!
//! ```
//! use std::sync::Arc;
//!
//! use forma_a2ui::conversation::{Conversation, Entered, Failed, Failure, Screen, Turn};
//! use forma_a2ui::{Catalog, Surface};
//! use serde_json::json;
//! # use axum::{extract::FromRequestParts, http::{request::Parts, StatusCode}};
//! # struct Session(u64);
//! # impl<S: Sync> FromRequestParts<S> for Session {
//! #     type Rejection = StatusCode;
//! #     async fn from_request_parts(_: &mut Parts, _: &S) -> Result<Self, StatusCode> { Err(StatusCode::UNAUTHORIZED) }
//! # }
//! # impl forma_ag_ui::Owner for Session { fn owner_key(&self) -> String { self.0.to_string() } }
//!
//! #[derive(Default, serde::Serialize, serde::Deserialize)]
//! struct Basket { items: Vec<String> }
//!
//! struct Shop;
//!
//! impl Conversation for Shop {
//!     type Owner = Session;   // who somebody is: what your sign-in extracts from a request
//!     type State = Basket;    // what the thread remembers. `()` when your database has it all
//!
//!     async fn screen(&self, _: &Session, basket: &Basket, entered: &Entered, catalogs: &[Arc<Catalog>]) -> Result<Screen, Failed> {
//!         let mut surface = Surface::new("basket", catalogs)?;
//!         surface.component("root", "Text", json!({ "text": format!("{} things", basket.items.len()) }))?;
//!         Ok(surface.into())
//!     }
//!
//!     async fn reply(&self, turn: &mut Turn<'_, Self>) -> Result<(), Failed> {
//!         let said = turn.said().map(str::to_owned);
//!         turn.state.items.extend(said);
//!         turn.show().await   // saves the state, and then sends its screen
//!     }                       // the run ends when this returns
//!
//!     fn failed(&self, failure: &Failure<'_>) { eprintln!("{failure}"); }
//! }
//! ```
//!
//! ```ignore
//! let talk = Conversations::new(Shop, setup)?;                        // before the server listens
//! Router::new().route("/orders", get(orders)).route("/agent", talk.agent())
//!
//! async fn orders(State(app): State<App>, session: Session) -> Result<PageResponse, StatusCode> {
//!     let ctx = app.talk.serve(&session, "orders", RenderCtx::new()).await;   // the thread "orders" of this person
//!     app.page.render(&Orders {}, &ctx).map_err(|_| StatusCode::INTERNAL_SERVER_ERROR)
//! }
//! ```

use std::collections::BTreeMap;
use std::fmt;
use std::future::Future;
use std::sync::Arc;
use std::time::SystemTime;

use axum::extract::{FromRequestParts, Request, State};
use axum::response::IntoResponse;
use axum::routing::{post, MethodRouter};
use forma_ag_ui::sse::frame;
use forma_ag_ui::types::{Event, Interrupt, StateSnapshotEvent, UserMessageContent};
use forma_ag_ui::{
    DefaultTrustPolicy, Owner, Rejection, Run, RunEndpoint, RunError, RunRequest, RunStream,
    SequenceError, StoreError, Thread, ThreadSink, ThreadSinkError, TrustedInput,
};
use forma_server::{PageResponse, RawHtml, RenderCtx, RenderError};
use ring::digest::{digest, SHA256};
use serde::de::DeserializeOwned;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use tokio::sync::Semaphore;

use crate::action::{ActionError, DecodedAction};
use crate::agui::{allow_surfaces, is_too_large, Asks, PageRequest, PageSurfaces, ACTIVITY};
use crate::capabilities::ServedCatalogs;
use crate::catalog::Catalog;
use crate::check::Problem;
use crate::server::{views, ViewsError};
use crate::ssr::{Page, SurfaceHtml, Views};
use crate::surface::{Surface, MAX_EVENT};
use crate::validate::Validator;

/// The name of the custom event that says that something was not done, in a run that came to its end all the same:
/// a press on something that the server does not offer any more, a state or a surface that is too large, or what
/// [`Turn::refuse`] names. Its value is `{"version": 1, "code": "..."}`. The page tells the person.
pub const REFUSED: &str = "forma.conversation.refused";

/// The name under which a thread keeps the ids of the surfaces that its screen made last.
const SCREEN: &str = "forma.conversation.screen";

/// How many surfaces are written as HTML at the same time. A drawing takes up to some 0.3 s of a processor and does
/// not yield, so it runs where such work may run, and a few at a time.
const DRAWN_AT_ONCE: usize = 4;

/// What only the application knows of a conversation. Nothing here has a default, so nothing is decided for it:
/// an implementation without one of the two types or the three functions does not compile.
pub trait Conversation: Send + Sync + Sized + 'static {
    /// Who somebody is: what your sign-in extracts from a request. Threads are kept by its key.
    type Owner: Owner + Send + Sync + 'static;
    /// What a thread remembers. It is the server's: loaded from the thread, changed by
    /// [`reply`](Self::reply), and saved by [`Turn::show`]. `Default` is the state of a thread that has had no run.
    /// An application whose database has it all says `()`.
    ///
    /// A release that changes its shape reads the old one too, in its `Deserialize`. A stored state that does not
    /// read is never taken for an empty one: the page leaves without its surfaces and the agent answers with
    /// `STATE_UNREADABLE`, so nothing is saved over it.
    type State: Serialize + DeserializeOwned + Default + Send + Sync + 'static;

    /// The screen of a state: one function, for the first response of the page and for every answer of the agent.
    /// `entered` is what the person typed into the surfaces, and nothing on a page that is being loaded. `catalogs`
    /// are the ones to draw with.
    ///
    /// It may wait, as for a database. Whatever it shows that is not in the state it reads here, each time.
    fn screen(
        &self,
        owner: &Self::Owner,
        state: &Self::State,
        entered: &Entered,
        catalogs: &[Arc<Catalog>],
    ) -> impl Future<Output = Result<Screen, Failed>> + Send;

    /// What the agent does with one request. Change `turn.state`, and [`show`](Turn::show) it. The run ends when
    /// this returns: with the questions of [`Turn::ask`], or else as a success, and with an error for an `Err`.
    ///
    /// A request that asks for the screen alone, as a page that was just opened does, is answered with
    /// [`screen`](Self::screen), and this is not called.
    fn reply(&self, turn: &mut Turn<'_, Self>) -> impl Future<Output = Result<(), Failed>> + Send;

    /// Your log. Whatever a conversation cannot do, or refuses, it says here, once: a store that fails, a state of
    /// another release, a screen that cannot be made or drawn, a state or a surface that is too large, a press that
    /// was refused, a state that was changed and never shown, a `reply` that gave an error. It holds no state and no
    /// word of a person.
    fn failed(&self, failure: &Failure<'_>);
}

/// One thing that a conversation could not do, for [`Conversation::failed`].
#[derive(Clone, Copy)]
#[non_exhaustive]
pub struct Failure<'a> {
    /// What it was, in a word that does not change: `STORE_FAILED`, `STATE_UNREADABLE`, `SCREEN_FAILED`,
    /// `NOT_DRAWN`, `TOO_LARGE`, `PRESS_REFUSED`, `STATE_NOT_SHOWN` or `REPLY_FAILED`.
    pub code: &'static str,
    /// The thread.
    pub thread_id: &'a str,
    /// Why, for a person who reads the log.
    pub detail: &'a dyn fmt::Display,
}

impl fmt::Display for Failure<'_> {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        let Self {
            code,
            thread_id,
            detail,
        } = self;
        write!(f, "{code} in the thread {thread_id}: {detail}")
    }
}

impl fmt::Debug for Failure<'_> {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        fmt::Display::fmt(self, f)
    }
}

/// The id of a thread: the name that the page's handler gave it, and a digest over the owner and that name.
///
/// The agent's route works the digest out again for whoever asks, and refuses a thread of another person with
/// `THREAD_NOT_YOURS`. A page stays open when somebody else signs in on the same browser, and what is pressed there
/// would otherwise be done to the thread of the new person. Nothing is kept for it, so an id is the same after a
/// restart, and a person has as many threads as the application has names: `"shopping"`, or `"list-42"`.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ThreadId(String);

impl ThreadId {
    /// The thread of this owner with this name. A name of up to 64 ASCII letters, digits, `-` and `_` is in the
    /// id as it is. Any other is in it as a digest.
    #[must_use]
    pub fn of(owner: &impl Owner, name: &str) -> Self {
        let is_plain = |byte: u8| byte.is_ascii_alphanumeric() || byte == b'-' || byte == b'_';
        let carried = if (1..=64).contains(&name.len()) && name.bytes().all(is_plain) {
            name.to_owned()
        } else {
            format!("~{}", hex(name.as_bytes()))
        };
        let bound = Self::bind(&owner.owner_key(), &carried);
        Self(format!("{carried}.{bound}"))
    }

    /// Whether `id` is a thread of this owner: what a request names is the page's word.
    #[must_use]
    pub fn is_of(owner: &impl Owner, id: &str) -> bool {
        let parts = id.rsplit_once('.');
        parts.is_some_and(|(carried, bound)| Self::bind(&owner.owner_key(), carried) == bound)
    }

    /// The key cannot run into the name: no name holds the byte between them.
    fn bind(owner_key: &str, carried: &str) -> String {
        hex(format!("{carried}\0{owner_key}").as_bytes())
    }

    /// The id, as a request names it.
    #[must_use]
    pub fn as_str(&self) -> &str {
        &self.0
    }
}

impl fmt::Display for ThreadId {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(&self.0)
    }
}

/// The first 128 bits of the SHA-256 of some bytes, in hexadecimal. It tells threads apart, and keeps no secret.
fn hex(bytes: &[u8]) -> String {
    let digest = digest(&SHA256, bytes);
    let half = digest.as_ref().iter().take(16);
    half.fold(String::new(), |text, byte| format!("{text}{byte:02x}"))
}

/// What a person entered into the surfaces that return their data: for each surface, the members of its data.
/// **It is user input.** An agent changes it to change what stands in a field, such as to empty one.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct Entered(BTreeMap<String, BTreeMap<String, Value>>);

impl Entered {
    /// A member of the data of a surface.
    #[must_use]
    pub fn get(&self, surface_id: &str, name: &str) -> Option<&Value> {
        self.0.get(surface_id)?.get(name)
    }

    /// The same as text, and an empty one where there is none.
    #[must_use]
    pub fn text(&self, surface_id: &str, name: &str) -> &str {
        let value = self.get(surface_id, name);
        value.and_then(Value::as_str).unwrap_or_default()
    }

    /// Sets a member of the data of a surface, for the next [`Turn::show`].
    pub fn set(&mut self, surface_id: &str, name: &str, value: Value) {
        let surface = self.0.entry(surface_id.to_owned()).or_default();
        surface.insert(name.to_owned(), value);
    }
}

/// The surfaces of a state, each with the place of the page that it stands in.
#[derive(Debug, Default)]
pub struct Screen(Vec<(Option<&'static str>, Surface)>);

impl Screen {
    /// A screen with no surface: of an application whose surfaces a model writes, or of a conversation in words.
    #[must_use]
    pub fn empty() -> Self {
        Self::default()
    }

    /// One more surface, in the conversation's own place.
    #[must_use]
    pub fn and(mut self, surface: Surface) -> Self {
        self.0.push((None, surface));
        self
    }

    /// One more surface, in another place of [`Setup::places`].
    #[must_use]
    pub fn at(mut self, place: &'static str, surface: Surface) -> Self {
        self.0.push((Some(place), surface));
        self
    }
}

impl From<Surface> for Screen {
    /// A surface in the conversation's own place.
    fn from(surface: Surface) -> Self {
        Self(vec![(None, surface)])
    }
}

/// Why a screen was not made, or a turn ended early.
#[derive(Debug)]
#[non_exhaustive]
pub enum Failed {
    /// A surface cannot be painted: what a builder refused.
    Surface(Vec<Problem>),
    /// The state, or a surface with all of its data, is larger than a page reads. Nothing was saved and nothing
    /// sent: the thread and the page are as they were, and `turn.state` is again what the thread has.
    TooLarge,
    /// The run cannot be written: the page has gone, or an event breaks an order rule.
    Run(RunError<ThreadSinkError>),
    /// Something else, in the application's words for its log: its database, or its model.
    Other(String),
}

impl Failed {
    /// Something of the application's own that failed. The words go to its log, and never to the page.
    pub fn other(error: impl fmt::Display) -> Self {
        Self::Other(error.to_string())
    }
}

impl From<RunError<ThreadSinkError>> for Failed {
    fn from(error: RunError<ThreadSinkError>) -> Self {
        Self::Run(error)
    }
}

impl From<Vec<Problem>> for Failed {
    fn from(problems: Vec<Problem>) -> Self {
        Self::Surface(problems)
    }
}

impl fmt::Display for Failed {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::Surface(problems) => {
                f.write_str("a surface cannot be painted")?;
                problems
                    .iter()
                    .try_for_each(|problem| write!(f, ": {problem}"))
            }
            Self::TooLarge => f.write_str("the state or a surface is larger than a page reads"),
            Self::Run(error) => error.fmt(f),
            Self::Other(error) => f.write_str(error),
        }
    }
}

impl std::error::Error for Failed {}

/// One request to the agent, with its run open. [`Conversation::reply`] gets it.
///
/// Its members are public. An application that needs more than the methods here, such as a tool call or a step,
/// writes `turn.run` itself, and loses nothing else.
#[allow(missing_debug_implementations)] // the state is the application's, and need not print
pub struct Turn<'a, C: Conversation> {
    /// Who asks.
    pub owner: &'a C::Owner,
    /// What the thread remembers. Change it, and [`show`](Self::show) it: nothing else saves it.
    pub state: C::State,
    /// What the person entered into the surfaces. Change it to change what stands in a field.
    pub entered: Entered,
    /// What the server takes from the request: the history, the answers to what was asked, the results of tools.
    pub input: TrustedInput,
    /// What the request says about the surfaces on its page.
    pub page: PageRequest,
    /// The run. It has started, and the conversation ends it.
    pub run: Run<ThreadSink>,
    /// The surfaces of the thread.
    pub surfaces: PageSurfaces,
    app: &'a C,
    /// The state as the thread has it now.
    saved: Value,
    /// The state as it was when the turn began, or when it was shown last: what `reply` has not changed.
    settled: Value,
    /// The state as the page has it: none of a page that is older than its thread.
    at_page: Option<Value>,
    /// What this run has sent of each surface, which the page has then.
    sent: BTreeMap<String, Surface>,
    /// The surfaces that the screen made when it was shown last.
    screen: Vec<String>,
    has_shown: bool,
    questions: Vec<Interrupt>,
    /// What was not done, for the person: see [`REFUSED`].
    refused: Vec<&'static str>,
    words: usize,
}

impl<C: Conversation> Turn<'_, C> {
    /// What the person said in words, if the request is for that.
    #[must_use]
    pub fn said(&self) -> Option<&str> {
        let question = self.input.question();
        match &question
            .filter(|_| self.page.asks == Asks::Question)?
            .content
        {
            UserMessageContent::String(text) => Some(text),
            UserMessageContent::Array(_) => None,
        }
    }

    /// The press on a surface, if it is of this name. Whether this person may do it is for you to decide. What
    /// its context holds from a field is what the page sent.
    #[must_use]
    pub fn pressed(&self, name: &str) -> Option<&DecodedAction> {
        match &self.page.asks {
            Asks::Action(action) if action.name == name => Some(action),
            _ => None,
        }
    }

    /// A press that was not taken: on something that this thread does not offer now, such as a button of a page
    /// that was open while the server started again. Do nothing of it. The conversation sends the screen as it is,
    /// tells the person, and says it in the log.
    #[must_use]
    pub fn refused(&self) -> Option<&ActionError> {
        match &self.page.asks {
            Asks::Refused(error) => Some(error),
            _ => None,
        }
    }

    /// The one way from the state to the page: saves the state with the thread, and then sends its screen. Each
    /// surface is kept with the thread before it is sent, so a page that loses the connection cannot press what the
    /// new surface does not offer. A page that has what the thread sent last gets what changed, and any other page
    /// gets all of it. A surface that the screen does not make any more leaves the page.
    ///
    /// # Errors
    ///
    /// [`Failed::TooLarge`] when the state or a surface is larger than a page reads. Then nothing was saved and
    /// nothing sent, `turn.state` is again what the thread has, the log has heard of it and the person is told when
    /// the run ends. So a thread never holds what cannot be shown. Any other error is of
    /// [`screen`](Conversation::screen), or the run cannot be written.
    pub async fn show(&mut self) -> Result<(), Failed> {
        let state = serde_json::to_value(&self.state).map_err(Failed::other)?;
        let catalogs = &self.page.catalogs;
        let screen = self
            .app
            .screen(self.owner, &self.state, &self.entered, catalogs);
        let screen = screen.await?;
        // All of it is made before any of it is sent: what does not fit leaves the thread and the page as they were.
        let before = self.surfaces.clone();
        let mut updates = Vec::new();
        for (_, surface) in &screen.0 {
            let old = match self.sent.get(surface.id()) {
                Some(old) => Some(old.clone()),
                None => self.surfaces.shown(&self.page, surface.id()),
            };
            match self.surfaces.show(old.as_ref(), surface) {
                Ok(update) => updates.push(update),
                Err(problems) => {
                    self.surfaces = before;
                    if is_too_large(&problems) {
                        return Err(self.too_large("a surface with all of its data"));
                    }
                    return Err(Failed::Surface(problems));
                }
            }
        }
        // A surface that the screen made before and does not make now leaves the page. So does one that an earlier
        // run began to write and never ended: nothing on it can be used.
        let made: Vec<String> = screen.0.iter().map(|(_, it)| it.id().to_owned()).collect();
        let left = self.screen.iter().filter(|id| !made.contains(id)).cloned();
        let mut gone: Vec<String> = left.collect();
        if !self.has_shown {
            gone.extend(self.surfaces.unwritten());
        }
        for id in &gone {
            updates.push(self.surfaces.remove(id));
        }
        // A state that says nothing is not sent: an application without one has `()`.
        let is_new = state != self.saved;
        if !state.is_null() && (is_new || self.at_page.as_ref() != Some(&state)) {
            let sent = if fits(&state) {
                self.run.state_snapshot(state.clone()).await
            } else {
                Err(SequenceError::StateTooLarge.into())
            };
            match sent {
                Ok(()) => {}
                Err(RunError::Sequence(SequenceError::StateTooLarge)) => {
                    self.surfaces = before;
                    return Err(self.too_large("the state"));
                }
                Err(error) => {
                    self.surfaces = before;
                    return Err(error.into());
                }
            }
            self.at_page = Some(state.clone());
        }
        self.settled.clone_from(&state);
        self.saved = state;
        if !self.has_shown {
            // What a run took away that the page lost.
            for gone in self.surfaces.remove_again(&self.page) {
                gone.send(&mut self.run).await?;
            }
        }
        self.has_shown = true;
        self.surfaces.keep(&mut self.run);
        if made != self.screen {
            self.run.keep(SCREEN, json!(made));
            self.screen = made;
        }
        for update in updates {
            update.send(&mut self.run).await?;
        }
        for id in gone {
            self.sent.remove(&id);
        }
        for (_, surface) in screen.0 {
            self.sent.insert(surface.id().to_owned(), surface);
        }
        Ok(())
    }

    /// The state goes back to what the thread has, and the log and the person hear of it.
    fn too_large(&mut self, what: &str) -> Failed {
        // Before its first run a thread has no state, and the run starts from the default.
        self.state = match &self.saved {
            Value::Object(none) if none.is_empty() => C::State::default(),
            saved => C::State::deserialize(saved).unwrap_or_default(),
        };
        let detail =
            format!("{what} is larger than a page reads, so it was not saved and not sent");
        self.app.failed(&Failure {
            code: "TOO_LARGE",
            thread_id: self.input.thread_id(),
            detail: &detail,
        });
        self.refuse("TOO_LARGE");
        Failed::TooLarge
    }

    /// Says something to the person in words, as one message of the assistant.
    ///
    /// # Errors
    ///
    /// When the run cannot be written.
    pub async fn say(&mut self, words: impl Into<String>) -> Result<(), Failed> {
        self.words += 1;
        let id = format!("{}/said-{}", self.input.run_id(), self.words);
        Ok(self.run.text(id, words).await?)
    }

    /// Asks the person something. The run then ends with the questions, and the next request brings the answers:
    /// `turn.input.answers()`. Until then the thread takes nothing else.
    pub fn ask(&mut self, questions: impl IntoIterator<Item = Interrupt>) {
        self.questions.extend(questions);
    }

    /// Tells the person that what they asked was not done, with a code that the page has words for, such as
    /// `LIST_FULL`. The run ends in order, and the page keeps what the person typed.
    pub fn refuse(&mut self, code: &'static str) {
        if !self.refused.contains(&code) {
            self.refused.push(code);
        }
    }

    /// Takes a surface off the page. Nothing on it can be used any more.
    ///
    /// # Errors
    ///
    /// When the run cannot be written.
    pub async fn remove(&mut self, surface_id: &str) -> Result<(), Failed> {
        let gone = self.surfaces.remove(surface_id);
        self.sent.remove(surface_id);
        self.surfaces.keep(&mut self.run);
        Ok(gone.send(&mut self.run).await?)
    }

    /// The page as this thread was shown it, for a model that writes a surface: give it to
    /// `agent::ModelKit::stream`. [`show`](Self::show) first, so that what the document brought is in it.
    #[must_use]
    pub fn shown(&mut self) -> Validator {
        self.surfaces.page(&self.page.catalogs)
    }

    /// Sends the next messages of a surface that is written while the run is open, such as those of
    /// `agent::Stream::next`. `page` is the validator that took them. Each part is kept with the thread before it
    /// is sent, and nothing on the surface can be used until [`written`](Self::written).
    ///
    /// A model writes a plan beside the surfaces of the screen (with the feature `agent`):
    ///
    #[cfg_attr(feature = "agent", doc = "```no_run")]
    #[cfg_attr(not(feature = "agent"), doc = "```ignore")]
    /// use forma_a2ui::agent::{Drawing, Message, ModelKit, StreamingProvider};
    /// use forma_a2ui::conversation::{Conversation, Failed, Turn};
    ///
    /// async fn plan<C: Conversation, P: StreamingProvider>(turn: &mut Turn<'_, C>, kit: &ModelKit, model: &P) -> Result<(), Failed>
    /// where
    ///     P::Error: std::fmt::Display,
    /// {
    ///     turn.show().await?;             // the screen first, in this run
    ///     let mut shown = turn.shown();   // the model draws on what the page has
    ///     let asked = vec![Message::User(turn.said().unwrap_or_default().to_owned())];
    ///     let (drawing, mut attempts) = (Drawing::new("plan", asked), Vec::new());
    ///     let mut parts = kit.stream(model, &mut shown, &drawing, &mut attempts);
    ///     while let Some(messages) = parts.next().await.map_err(Failed::other)? {
    ///         turn.write("plan", parts.page(), &messages).await?;
    ///     }
    ///     turn.written("plan", &shown).await
    /// }
    /// ```
    ///
    /// A surface that a model wrote is the thread's and not the screen's. A page that is loaded later asks for it,
    /// because the document says that the thread has more than it shows.
    ///
    /// # Errors
    ///
    /// When the surface does not fit into one event, or the run cannot be written.
    pub async fn write(
        &mut self,
        surface_id: &str,
        page: &Validator,
        messages: &[Value],
    ) -> Result<(), Failed> {
        let update = self.surfaces.add(&self.page, page, surface_id, messages)?;
        self.surfaces.keep(&mut self.run);
        Ok(update.send(&mut self.run).await?)
    }

    /// The surface is written to its end, and offers something again.
    ///
    /// # Errors
    ///
    /// When the rest does not fit into one event, or the run cannot be written.
    pub async fn written(&mut self, surface_id: &str, page: &Validator) -> Result<(), Failed> {
        let rest = self.surfaces.written(page, surface_id)?;
        self.surfaces.keep(&mut self.run);
        Ok(rest.send(&mut self.run).await?)
    }

    /// Ends the run, however `reply` ended.
    async fn end(mut self, mut result: Result<(), Failed>) {
        let (app, thread_id) = (self.app, self.input.thread_id().to_owned());
        let say = |code: &'static str, detail: &dyn fmt::Display| {
            app.failed(&Failure {
                code,
                thread_id: &thread_id,
                detail,
            });
        };
        let not_taken = self.refused().map(ActionError::code);
        if let (Ok(()), Some(why)) = (&result, not_taken) {
            let detail =
                format!("a press was not taken ({why}), and the page was sent the screen as it is");
            say("PRESS_REFUSED", &detail);
            self.refuse("PRESS_REFUSED");
            if !self.has_shown {
                result = self.show().await;
            }
        }
        if result.is_ok() && serde_json::to_value(&self.state).ok().as_ref() != Some(&self.settled)
        {
            say(
                "STATE_NOT_SHOWN",
                &"the state was changed after the last show(), or never shown, so it is not saved",
            );
            // On an error the page has gone.
            let _ = self.run.fail(NOT_KEPT, "STATE_NOT_SHOWN").await;
            return;
        }
        // On an error below the page has gone.
        match result {
            // The page has gone, which is nobody's fault.
            Err(Failed::Run(RunError::Sink(_))) => {}
            Err(Failed::TooLarge) => drop(self.run.fail(TOO_LARGE, "TOO_LARGE").await),
            Err(error) => {
                say("REPLY_FAILED", &error);
                let _ = self.run.fail(REPLY_FAILED, "REPLY_FAILED").await;
            }
            Ok(()) => {
                for code in self.refused {
                    let told = json!({ "version": 1, "code": code });
                    if self.run.custom(REFUSED, told).await.is_err() {
                        return;
                    }
                }
                if self.questions.is_empty() {
                    let _ = self.run.complete().await;
                } else {
                    let _ = self.run.interrupt(self.questions).await;
                }
            }
        }
    }
}

const NOT_KEPT: &str = "What was asked was not kept.";
const TOO_LARGE: &str = "That is more than can be kept here. Nothing was changed.";
const REPLY_FAILED: &str = "The assistant could not answer.";

/// Whether a page reads a state: as one event, with room for what stands around it in a thread.
fn fits(state: &Value) -> bool {
    let event = Event::StateSnapshot(StateSnapshotEvent {
        snapshot: state.clone(),
        ..Default::default()
    });
    frame(&event).is_ok_and(|frame| frame.len() <= MAX_EVENT - 2_048)
}

/// What a conversation is made of, once. Each member has to be written.
#[allow(missing_debug_implementations, clippy::exhaustive_structs)]
pub struct Setup<'a> {
    /// The documents of the catalogs that the server draws with, as JSON. The newest first.
    pub catalogs: &'a [&'a str],
    /// The text of the build's `manifest.json`, which lists the compiled views of each catalog.
    pub manifest: &'a str,
    /// Gives a file of the build by its name, such as an embedded one. Each is held to its digest.
    pub file: &'a dyn Fn(&str) -> Option<Vec<u8>>,
    /// Renders the page once with the context that it is given, as the page's handler does. It is called before
    /// the server listens, with every place filled: a place that the page's markup does not have stops the server
    /// here, and no request.
    pub page: &'a dyn Fn(&RenderCtx) -> Result<PageResponse, RenderError>,
    /// The names of the places in the page's markup that surfaces stand in:
    /// `<div data-forma-place="NAME"></div>`, outside every island. The first one is the conversation's own.
    pub places: &'a [&'static str],
    /// Your public origin, from your configuration and never from a request. Media may come from there.
    pub origin: &'a str,
    /// The path of the page. A relative address of media continues it.
    pub path: &'a str,
    /// What the application calls the frame around a surface. The page reads it from the document.
    pub label: &'a str,
    /// The language of the page.
    pub locale: &'a str,
    /// The endpoint of the agent's route, with the store of the threads: `RunEndpoint::new(store)`, and its
    /// budget, its audit log, its limits. Each visitor is a thread: keep them where they expire, or sign people in.
    /// Its policy is set here, from `policy`.
    pub endpoint: RunEndpoint,
    /// What else a page may send, such as the results of the tools that it runs: `DefaultTrustPolicy::new()` for
    /// nothing. The surfaces are let in already, and the state of a page is never read.
    pub policy: DefaultTrustPolicy,
}

/// Why a conversation cannot start. The server does not listen then.
#[derive(Debug)]
#[non_exhaustive]
pub enum StartError {
    /// A catalog's document cannot be read.
    Catalog(String),
    /// The compiled views of a catalog are missing, or a server cannot draw one.
    Views(ViewsError),
    /// The page does not render with its places filled: `RENDER-106` names a place that its markup does not have.
    Page(Box<RenderError>),
    /// No place was named.
    NoPlace,
}

impl fmt::Display for StartError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::Catalog(message) => f.write_str(message),
            Self::Views(error) => error.fmt(f),
            Self::Page(error) => error.fmt(f),
            Self::NoPlace => f.write_str("Setup::places names no place: write the name of the element that the surfaces stand in, as in <div data-forma-place=\"NAME\"></div>"),
        }
    }
}

impl std::error::Error for StartError {}

/// The conversations of an application: one [`Conversation`], with all that a request needs. Clones share
/// everything.
#[allow(missing_debug_implementations)]
pub struct Conversations<C: Conversation> {
    app: Arc<C>,
    endpoint: RunEndpoint,
    served: Arc<ServedCatalogs>,
    catalogs: Arc<[Arc<Catalog>]>,
    views: Arc<[Views]>,
    drawn_for: Arc<Page>,
    places: Arc<[&'static str]>,
    drawing: Arc<Semaphore>,
}

impl<C: Conversation> Clone for Conversations<C> {
    fn clone(&self) -> Self {
        Self {
            app: Arc::clone(&self.app),
            endpoint: self.endpoint.clone(),
            served: Arc::clone(&self.served),
            catalogs: Arc::clone(&self.catalogs),
            views: Arc::clone(&self.views),
            drawn_for: Arc::clone(&self.drawn_for),
            places: Arc::clone(&self.places),
            drawing: Arc::clone(&self.drawing),
        }
    }
}

/// What a page is sent of its thread.
#[derive(Default)]
struct Drawn {
    /// The surfaces, from the state that the thread has. Empty when one cannot be read, made, written or kept.
    html: Vec<(&'static str, SurfaceHtml)>,
    /// Whether the thread has more than that: a run is open or was cut, a question waits for an answer, words were
    /// said, a surface is on it that the screen does not make, or one of the screen could not be put into the
    /// document. The page then asks for its thread.
    has_more: bool,
}

impl<C: Conversation> Conversations<C> {
    /// Before the server listens: reads the catalogs, loads their compiled views and holds each to its digest,
    /// renders the page once to see that it has every place, and gives the endpoint its policy.
    ///
    /// # Errors
    ///
    /// When a catalog cannot be read, a view is missing or cannot be drawn, or the page lacks a place. Do not start
    /// then.
    pub fn new(app: C, setup: Setup<'_>) -> Result<Self, StartError> {
        let mut catalogs = Vec::new();
        let mut drawn_with = Vec::new();
        for document in setup.catalogs {
            let unreadable = |error: &dyn fmt::Display| StartError::Catalog(error.to_string());
            let document: Value =
                serde_json::from_str(document).map_err(|error| unreadable(&error))?;
            let catalog = Catalog::from_json(&document).map_err(|error| unreadable(&error))?;
            let catalog = Arc::new(catalog);
            let views = views(setup.manifest, Arc::clone(&catalog), setup.file);
            drawn_with.push(views.map_err(StartError::Views)?);
            catalogs.push(catalog);
        }
        if setup.places.is_empty() {
            return Err(StartError::NoPlace);
        }
        let filled = setup.places.iter().fold(RenderCtx::new(), |ctx, place| {
            ctx.with_place(*place, RawHtml::trusted(String::new()))
        });
        (setup.page)(&filled).map_err(|error| StartError::Page(Box::new(error)))?;
        let policy = allow_surfaces(setup.policy);
        Ok(Self {
            app: Arc::new(app),
            endpoint: setup.endpoint.policy(policy).state_from_thread(),
            served: Arc::new(ServedCatalogs::new(catalogs.clone())),
            catalogs: catalogs.into(),
            views: drawn_with.into(),
            drawn_for: Arc::new(Page {
                locale: setup.locale.to_owned(),
                time_zone: None,
                media_origins: vec![setup.origin.to_owned()],
                label: setup.label.to_owned(),
                address: Some(format!("{}{}", setup.origin, setup.path)),
            }),
            places: setup.places.into(),
            drawing: Arc::new(Semaphore::new(DRAWN_AT_ONCE)),
        })
    }

    /// The application's own part.
    #[must_use]
    pub fn app(&self) -> &C {
        &self.app
    }

    /// The catalogs that the server draws with, the newest first.
    #[must_use]
    pub fn catalogs(&self) -> &[Arc<Catalog>] {
        &self.catalogs
    }

    /// The endpoint, for a handler of your own that takes a `RunRequest`, and for its store: a route that deletes
    /// a thread, or a test that reads one.
    #[must_use]
    pub fn endpoint(&self) -> &RunEndpoint {
        &self.endpoint
    }

    /// The route of the agent, for `POST`.
    pub fn agent<S>(&self) -> MethodRouter<S>
    where
        S: Clone + Send + Sync + 'static,
        C::Owner: FromRequestParts<S>,
    {
        let this = self.clone();
        post(move |State(state): State<S>, request: Request| async move {
            let request = RunRequest::read(this.endpoint.clone(), request, &state).await?;
            this.run(request).await.map_err(IntoResponse::into_response)
        })
    }

    /// What the route of the agent does with a request, for a handler of your own: refuses a thread that is not
    /// this person's and a state that cannot be read, reads what the page says of its surfaces, and starts the run
    /// for [`Conversation::reply`].
    ///
    /// # Errors
    ///
    /// A [`Rejection`], which is an HTTP error. No run has started then.
    pub async fn run(&self, request: RunRequest<C::Owner>) -> Result<RunStream, Rejection> {
        let request = request.owning(ThreadId::is_of)?;
        // A thread is made when the server names it, for a page: `serve`, or `open`. No request makes one, so a
        // person has the threads that the application gave them, and a thread that was deleted does not come back.
        if request.is_new() {
            return Err(Rejection::ThreadNotYours);
        }
        let input = request.input();
        let state: C::State = request.state().inspect_err(|_| {
            self.app.failed(&Failure {
                code: "STATE_UNREADABLE",
                thread_id: input.thread_id(),
                detail: &forma_ag_ui::Unreadable,
            });
        })?;
        // What this person's thread has kept: also what `serve` recorded when it wrote the document.
        let surfaces = PageSurfaces::of(input);
        // An HTTP 422 when the page has none of these catalogs.
        let page = PageRequest::read(input, &self.served, &surfaces, SystemTime::now())?;
        let app = Arc::clone(&self.app);
        let respond = request.respond_as(move |owner, input, run| async move {
            let entered = page.data.clone().map(|data| data.surfaces);
            let screen = input.kept(SCREEN).cloned();
            let screen = screen.and_then(|ids| serde_json::from_value(ids).ok());
            let screen: Vec<String> = screen.unwrap_or_default();
            let saved = input.state().clone();
            // Nothing but the screen is asked for: of a page that was just opened, or to undo.
            let is_paint = page.asks == Asks::Paint
                && input.answers().is_empty()
                && input.repeated_answers().is_empty()
                && input.results().is_empty();
            // A thread that has had no run has no state, and its turn begins with the default of the type.
            let settled = serde_json::to_value(&state).unwrap_or_default();
            let mut turn = Turn {
                owner: &owner,
                state,
                settled,
                entered: Entered(entered.unwrap_or_default()),
                at_page: input.page_shows(&saved).then(|| saved.clone()),
                saved,
                input,
                page,
                run,
                surfaces,
                app: &*app,
                sent: BTreeMap::new(),
                screen,
                has_shown: false,
                questions: Vec::new(),
                refused: Vec::new(),
                words: 0,
            };
            let result = if is_paint {
                turn.show().await
            } else {
                app.reply(&mut turn).await
            };
            turn.end(result).await;
        });
        respond.await
    }

    /// The one call of the page's handler: puts the surfaces of this person's thread into their places, and with
    /// them what the page's `conversation` reads there. `thread` is the name of the thread, such as `"shopping"` or
    /// `"list-42"`: a person has one thread for each name. Render the page with the context that comes back.
    ///
    /// The thread is made here, if it is new: the agent's route takes no thread that the server has not named. What
    /// the surfaces offer is saved with it before this returns, so a press on the page is taken.
    /// A page whose surfaces cannot be read, made, written or kept leaves without them and asks for them, and
    /// [`Conversation::failed`] hears why. A drawing does not hold up other requests.
    pub async fn serve(&self, owner: &C::Owner, thread: &str, ctx: RenderCtx) -> RenderCtx {
        let thread_id = ThreadId::of(owner, thread);
        let drawn = self.drawn(owner, thread_id.as_str()).await;
        let say = |code: &'static str, detail: &dyn fmt::Display| {
            self.app.failed(&Failure {
                code,
                thread_id: thread_id.as_str(),
                detail,
            });
        };
        let locale = &self.drawn_for.locale;
        let mut ctx = ctx;
        if let Some(other) = ctx.lang().filter(|lang| lang != locale) {
            // The page would refuse the surfaces and draw them again, so it leaves without them.
            let detail = format!("the handler set the language {other:?}, and the conversation was set up with {locale:?}");
            say("NOT_DRAWN", &detail);
        } else {
            ctx = ctx.with_lang(locale.clone());
            for (place, html) in drawn.html {
                // A surface is vouched for as markup here as in `server::with_surface`: only `ssr` makes a
                // `SurfaceHtml`, from a surface that passed every check, with each word of an agent escaped.
                ctx = ctx.with_place(place, RawHtml::trusted(html.into_html()));
            }
        }
        let mut mark = String::from("<template data-forma-thread=\"");
        forma_ir::escape_attribute(&mut mark, thread_id.as_str());
        mark.push_str("\" data-label=\"");
        forma_ir::escape_attribute(&mut mark, &self.drawn_for.label);
        mark.push_str(if drawn.has_more {
            "\" data-more></template>"
        } else {
            "\"></template>"
        });
        // Markup of this crate alone: the two values are escaped as the walker escapes an attribute.
        let own = self.places.first().copied().unwrap_or_default();
        ctx.with_place(own, RawHtml::trusted(mark))
    }

    /// Names a thread of this person without drawing anything, and gives its id: for a page that no handler of
    /// this server draws, which passes the id to `conversation` as `threadId`. The agent's route takes only a thread
    /// that `serve` or this has named.
    pub async fn open(&self, owner: &C::Owner, thread: &str) -> ThreadId {
        let thread_id = ThreadId::of(owner, thread);
        let _ = self.named(&owner.owner_key(), thread_id.as_str()).await;
        thread_id
    }

    /// The thread as the store has it, with its revision. One that is not there is made, and saved.
    async fn named(&self, key: &str, thread_id: &str) -> Option<(Thread, u64)> {
        let store = self.endpoint.store();
        // Another request may make the thread in between. Then read it, once.
        for _ in 0..2 {
            let made = match store.load(key, thread_id).await {
                Ok(Some(stored)) => return Some((stored.thread, stored.revision)),
                Ok(None) => store.save(key, thread_id, None, &Thread::default()).await,
                Err(error) => Err(error),
            };
            match made {
                Ok(revision) => return Some((Thread::default(), revision)),
                Err(StoreError::Conflict) => {}
                Err(error) => {
                    self.app.failed(&Failure {
                        code: "STORE_FAILED",
                        thread_id,
                        detail: &error,
                    });
                    return None;
                }
            }
        }
        None
    }

    async fn drawn(&self, owner: &C::Owner, thread_id: &str) -> Drawn {
        let say = |code: &'static str, detail: &dyn fmt::Display| {
            self.app.failed(&Failure {
                code,
                thread_id,
                detail,
            });
        };
        let (key, store) = (owner.owner_key(), self.endpoint.store());
        let mut drawn = Drawn::default();
        // Whether the document has every surface of the screen. A page that lacks one asks for it.
        let mut is_whole = false;
        // Another tab may save the thread in between. Then read it again, once.
        for _ in 0..2 {
            let Some((mut thread, revision)) = self.named(&key, thread_id).await else {
                break;
            };
            let mut surfaces = PageSurfaces::of_thread(&thread);
            drawn.has_more =
                thread.is_cut() || !thread.interrupts().is_empty() || !thread.entries().is_empty();
            let state: C::State = match thread.state_as() {
                Ok(state) => state,
                Err(unreadable) => {
                    say("STATE_UNREADABLE", &unreadable);
                    break;
                }
            };
            let entered = Entered::default();
            let screen = self.app.screen(owner, &state, &entered, &self.catalogs);
            let screen = match screen.await {
                Ok(screen) => screen,
                Err(error) => {
                    say("SCREEN_FAILED", &error);
                    break;
                }
            };
            // A surface of the thread that the screen does not make, such as one that a model wrote.
            let made = |id: &str| screen.0.iter().any(|(_, surface)| surface.id() == id);
            drawn.has_more |= thread.activities().any(|activity| {
                let id = activity.id.strip_prefix(ACTIVITY);
                let id = id.and_then(|id| id.strip_prefix('-'));
                id.is_some_and(|id| !made(id) && surfaces.issued().sends_data_model(id).is_some())
            });
            let Some((written, html)) = self.write(surfaces, screen, &say).await else {
                break;
            };
            surfaces = written;
            // A press on a served button is taken only from a thread that has recorded what the surface offers. A
            // page that is loaded again offers what it did, and saves nothing.
            let before = thread.clone();
            surfaces.keep_in(&mut thread);
            if thread == before {
                (drawn.html, is_whole) = (html, true);
                break;
            }
            // A run may be open, and could not save its end over ours. So the page leaves without the surfaces,
            // which its script then asks for.
            if thread.is_cut() {
                break;
            }
            match store.save(&key, thread_id, Some(revision), &thread).await {
                Ok(_) => {
                    (drawn.html, is_whole) = (html, true);
                    break;
                }
                Err(StoreError::Conflict) => {}
                Err(error) => {
                    say("STORE_FAILED", &error);
                    break;
                }
            }
        }
        drawn.has_more |= !is_whole;
        drawn
    }

    /// Writes the surfaces of a screen as HTML, where such work may run, and records what they offer. `None` when
    /// one of them cannot be written: the page then asks for all of them.
    async fn write(
        &self,
        mut surfaces: PageSurfaces,
        screen: Screen,
        say: &(dyn Fn(&'static str, &dyn fmt::Display) + Sync),
    ) -> Option<(PageSurfaces, Vec<(&'static str, SurfaceHtml)>)> {
        let own = self.places.first().copied()?;
        let mut placed = Vec::new();
        for (place, surface) in screen.0 {
            let place = place.unwrap_or(own);
            if !self.places.contains(&place) {
                let detail = format!("the screen puts the surface {:?} into the place {place:?}, which Setup::places does not name", surface.id());
                say("SCREEN_FAILED", &detail);
                return None;
            }
            placed.push((place, surface));
        }
        let (views, page) = (Arc::clone(&self.views), Arc::clone(&self.drawn_for));
        let permit = Arc::clone(&self.drawing).acquire_owned().await.ok()?;
        let work = tokio::task::spawn_blocking(move || {
            let _permit = permit;
            let mut html = Vec::new();
            for (place, surface) in &placed {
                // No state goes into the document: the page sends none back.
                match surfaces.serve(surface, None, &views, &page) {
                    Ok(written) => html.push((*place, written)),
                    Err(error) => return Err(error.to_string()),
                }
            }
            Ok((surfaces, html))
        });
        match work.await {
            Ok(Ok(written)) => Some(written),
            Ok(Err(error)) => {
                say("NOT_DRAWN", &error);
                None
            }
            Err(error) => {
                say("NOT_DRAWN", &error);
                None
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    struct Session(&'static str);

    impl Owner for Session {
        fn owner_key(&self) -> String {
            self.0.to_owned()
        }
    }

    #[test]
    fn the_thread_of_an_owner_is_the_same_after_a_restart_and_nobody_elses() {
        let id = ThreadId::of(&Session("ann"), "shopping");
        // Written down: a release that works it out otherwise would part everybody from their thread.
        assert_eq!(id.as_str(), "shopping.c1e2d79d7014b3baea2585a47034f633");
        assert!(ThreadId::is_of(&Session("ann"), id.as_str()));
        assert!(!ThreadId::is_of(&Session("bob"), id.as_str()));
        assert_ne!(id, ThreadId::of(&Session("ann"), "orders"));
        // A constant, a bare name and a digest of somebody else are nobody's thread.
        for other in ["shopping", "shopping.", ".", "", "shopping.0000"] {
            assert!(!ThreadId::is_of(&Session("ann"), other), "{other}");
        }
    }

    #[test]
    fn a_name_that_an_id_cannot_carry_is_carried_as_a_digest() {
        let long = "x".repeat(10_000);
        for name in [
            "",
            "a.b",
            "list 42",
            "\u{0}",
            "\"><script>",
            "Größe",
            long.as_str(),
        ] {
            let id = ThreadId::of(&Session("ann"), name);
            let is_plain = |byte: u8| byte.is_ascii_alphanumeric() || b"-_~.".contains(&byte);
            assert!(id.as_str().bytes().all(is_plain), "{id}");
            assert!(id.as_str().len() <= 100, "{id}");
            assert!(ThreadId::is_of(&Session("ann"), id.as_str()));
            assert!(!ThreadId::is_of(&Session("bob"), id.as_str()));
        }
        // The key and the name do not run into each other.
        assert_ne!(
            ThreadId::of(&Session("b"), "a").as_str().rsplit_once('.'),
            ThreadId::of(&Session(""), "a\0b").as_str().rsplit_once('.')
        );
        assert_ne!(
            ThreadId::of(&Session("ann"), "a.b"),
            ThreadId::of(&Session("ann"), "a_b")
        );
    }
}
