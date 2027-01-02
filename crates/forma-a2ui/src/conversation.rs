//! A conversation with an agent, held on the server. With the feature `conversation`. The page's half is
//! `conversation` of `@getforma/a2ui/conversation`.
//!
//! An application implements [`Conversation`] with what only it knows: who somebody is, what a thread remembers,
//! its screen, and what its agent does. [`Conversations`] is made of that once, before the server listens. It gives
//! the route of the agent, and one call for the page's own handler: [`serve`](Conversations::serve).
//!
//! **The state is the server's.** It is loaded from the thread, [`reply`](Conversation::reply) changes it, and
//! [`Turn::show`] saves it and then sends its screen. What a page sends as state is not read, and no page gets the
//! state. So a press in an older tab acts on the state as it is, nobody's list is saved for somebody else, and what
//! no surface shows stays on the server.
//!
//! ```
//! use forma_a2ui::conversation::{Conversation, Failed, Failure, Screen, Showing, Turn};
//! use forma_a2ui::Surface;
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
//!     async fn screen(&self, showing: &Showing<'_, Self>) -> Result<Screen, Failed> {
//!         let mut surface = Surface::new("basket", showing.catalogs)?;
//!         surface.component("root", "Text", json!({ "text": format!("{} things", showing.state.items.len()) }))?;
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

#[cfg(feature = "agent")]
mod draw;
#[cfg(feature = "agent")]
mod press;
#[cfg(feature = "agent")]
pub(crate) mod reads;

use std::collections::hash_map::RandomState;
use std::collections::{BTreeMap, BTreeSet};
use std::fmt;
use std::future::Future;
use std::hash::BuildHasher;
use std::sync::Arc;
use std::time::{Duration, SystemTime};

use axum::extract::{FromRequestParts, Request, State};
use axum::http::uri::Authority;
use axum::response::IntoResponse;
use axum::routing::{post, MethodRouter};
use forma_ag_ui::types::{Interrupt, Message, ToolMessage, UserMessageContent};
use forma_ag_ui::{
    Answer, BoxFuture, DefaultTrustPolicy, Owner, Rejection, Run, RunEndpoint, RunError,
    RunRequest, RunStream, SequenceError, StoreError, Stored, Thread, ThreadSink, ThreadSinkError,
    ThreadStore, TrustedInput,
};
use forma_server::{PageResponse, RawHtml, RenderCtx, RenderError};
use ring::digest::{digest, SHA256};
use serde::de::DeserializeOwned;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use tokio::sync::{OwnedSemaphorePermit, Semaphore};

use crate::action::{ActionError, DecodedAction};
use crate::agui::{allow_surfaces, is_too_large, Asks, PageRequest, PageSurfaces, ACTIVITY};
use crate::capabilities::ServedCatalogs;
use crate::catalog::Catalog;
use crate::check::Problem;
use crate::dataset::DatasetError;
use crate::server::{views, ViewsError};
use crate::ssr::{Page, SurfaceHtml, Views};
use crate::surface::Surface;
use crate::types::ErrorCode;
use crate::validate::Validator;

/// The name of the custom event that says that something was not done, in a run that came to its end all the same:
/// a press on something that the server does not offer any more, a state or a surface that is too large, or what
/// [`Turn::refuse`] names. Its value is `{"version": 1, "code": "..."}`. The page tells the person.
pub const REFUSED: &str = "forma.conversation.refused";

/// The name of the custom event that says that an earlier run never came to its end, as when its page was loaded again.
/// Its value is `{"version": 1, "surfaces": ["..."], "messages": ["..."]}`. `surfaces` are those that it began to write:
/// this run took them away, because nothing on them could be used, and did not write them anew. `messages` are the ids of
/// what it had said so far, which stands there as it is. They are named only to a page that has them, or is sent them in
/// this run, and wait for one otherwise. Where there is none there is no such member. The event
/// comes once, at the end of the run: that of a page that opens, or the next one. What this run was asked for was done
/// all the same. The page tells the person, unless its own run is the one that broke off, which they know, or there are
/// only surfaces and each is there by then: the agent may call a tool of the page first, and write it in the run after.
pub const NOT_FINISHED: &str = "forma.conversation.not_finished";

/// The name under which a thread keeps the ids of the surfaces that its screen made last, for a run or for a
/// document. What the next screen does not make of them leaves the page.
const SCREEN: &str = "forma.conversation.screen";

/// The name under which a thread keeps the name that the application gave it: its id has a digest for a name with
/// anything but letters, digits, `-` and `_`.
const NAME: &str = "forma.conversation.name";
/// Under this a thread keeps that the page of its last run did not get all that the thread has: it had missed a run, and
/// this one could not show the screen, as when a surface was too large. The page names the run all the same, because it
/// came to its end, so its next request is painted in full.
const BEHIND: &str = "forma.conversation.behind";
/// The ids of messages that broke off, of which nobody was told yet: no run that came to its end since was of a page
/// that shows them.
const UNTOLD: &str = "forma.conversation.untold";

/// How many surfaces are written as HTML at the same time. A drawing takes up to some 0.3 s of a processor and does
/// not yield, so it runs where such work may run, and a few at a time.
const DRAWN_AT_ONCE: usize = 4;

/// How long a page waits for its turn to be drawn, each time that it is: twice at the most. Then it
/// leaves without its surfaces, and its script asks for them.
const DRAWING_WAIT: Duration = Duration::from_secs(1);

/// Who is drawn for, a few at a time and one person once: however many pages somebody loads, the others have their turn.
struct Drawings {
    all: Arc<Semaphore>,
    /// One place for each owner, found by a hash that nobody outside can work out. Two owners share one now and then.
    of_owner: Vec<Arc<Semaphore>>,
    hasher: RandomState,
}

impl Drawings {
    fn new() -> Self {
        let places = (0..64).map(|_| Arc::new(Semaphore::new(1)));
        Self {
            all: Arc::new(Semaphore::new(DRAWN_AT_ONCE)),
            of_owner: places.collect(),
            hasher: RandomState::new(),
        }
    }

    /// A turn for this owner, until both are dropped. `None` when none came in [`DRAWING_WAIT`].
    async fn turn(&self, owner_key: &str) -> Option<[OwnedSemaphorePermit; 2]> {
        let place = usize::try_from(self.hasher.hash_one(owner_key) % 64).ok()?;
        let (own, all) = (self.of_owner.get(place)?.clone(), Arc::clone(&self.all));
        let turn = async {
            Some([
                own.acquire_owned().await.ok()?,
                all.acquire_owned().await.ok()?,
            ])
        };
        tokio::time::timeout(DRAWING_WAIT, turn).await.ok()?
    }
}

/// What only the application knows of a conversation. The two types and the three functions have no default, so
/// nothing is decided for the application: an implementation without one of them does not compile.
pub trait Conversation: Send + Sync + Sized + 'static {
    /// Who somebody is: what your sign-in extracts from a request. Threads are kept by its key.
    type Owner: Owner + Send + Sync + 'static;
    /// What a thread remembers. It is the server's: loaded from the thread, changed by
    /// [`reply`](Self::reply), and saved by [`Turn::show`]. `Default` is the state of a thread that has had no run.
    /// An application whose database has it all says `()`.
    ///
    /// **No page gets it**, not in a run, not with a reload and not in the document. A person sees of it what
    /// [`screen`](Self::screen) puts on a surface, and what `reply` says.
    ///
    /// A release that changes its shape reads the old one too, in its `Deserialize`. A stored state that does not
    /// read is never taken for an empty one: the page leaves without its surfaces and the agent answers with
    /// `STATE_UNREADABLE`, so nothing is saved over it.
    type State: Serialize + DeserializeOwned + Default + Send + Sync + 'static;

    /// The screen of a state: one function, for the first response of the page and for every answer of the agent.
    /// [`Showing`] says for whom and for which thread it is, and has the state, what the person typed, and the catalogs.
    ///
    /// It may wait, as for a database. Whatever it shows that is not in the state it reads here, each time.
    fn screen(
        &self,
        showing: &Showing<'_, Self>,
    ) -> impl Future<Output = Result<Screen, Failed>> + Send;

    /// What the agent does with one request. Change `turn.state`, and [`show`](Turn::show) it. The run ends when
    /// this returns: with the questions of [`Turn::ask`], or else as a success, and with an error for an `Err`.
    ///
    /// A reply that changed no state and never called `show` is followed by the screen as it is: it may have
    /// changed a table that the screen reads. A state that was changed and not shown is an error,
    /// `STATE_NOT_SHOWN`, because it is not saved.
    ///
    /// A request that asks for the screen alone, as a page that was just opened does, is answered with
    /// [`screen`](Self::screen), and this is not called.
    fn reply(&self, turn: &mut Turn<'_, Self>) -> impl Future<Output = Result<(), Failed>> + Send;

    /// Your log. Whatever a conversation cannot do, or refuses, it says here, once: a store that fails, a state of
    /// another release, a screen that cannot be made or drawn, a state or a surface that is too large, a state that
    /// does not read back, a press that was refused, a state that was changed and never shown, an `entered` that was
    /// set for nothing, a `reply` that gave an error. What the conversation writes itself holds no state and no word of a
    /// person. An error of yours, in [`Failed::Other`], is there in its own words, and so is that of your model's
    /// provider, in [`Failed::Model`].
    ///
    /// Two things are not said here. A panic is in the output of the process, and the page hears that the run broke
    /// off. And a store that never answers has not failed: give it a timeout of its own.
    fn failed(&self, failure: &Failure<'_>);

    /// Your log of what a model cost, with the feature `agent`: each request of [`Turn::draw`] to a model, with its
    /// tokens and what became of it. It is called when the drawing is over, and also when the run is dropped in the
    /// middle because the person left: the request that was open then is told as unfinished, with what the provider
    /// had said of its cost. An attempt holds numbers, codes and names of the catalog, and no word that was said, so
    /// `tracing::info!("{attempt}")` can go where your other logs go. The default does nothing.
    #[cfg(feature = "agent")]
    fn attempted(&self, attempt: &crate::agent::Attempt) {
        let _ = attempt;
    }
}

/// What a screen is made of, for [`Conversation::screen`].
#[allow(missing_debug_implementations)] // the state is the application's, and need not print
#[non_exhaustive]
pub struct Showing<'a, C: Conversation> {
    /// Whose screen it is.
    pub owner: &'a C::Owner,
    /// The name of the thread, as the page's handler gave it to [`serve`](Conversations::serve) or
    /// [`open`](Conversations::open). An application with a conversation for each list, `"list-42"`, reads its database
    /// by it. It is the server's word: no page can name a thread that the server did not.
    pub thread: &'a str,
    /// What the thread remembers.
    pub state: &'a C::State,
    /// What the person typed into the surfaces. Nothing on a page that is being loaded.
    pub entered: &'a Entered,
    /// The catalogs to draw with.
    pub catalogs: &'a [Arc<Catalog>],
}

/// One thing that a conversation could not do, for [`Conversation::failed`].
#[derive(Clone, Copy)]
#[non_exhaustive]
pub struct Failure<'a> {
    /// What it was, in a word that does not change: `STORE_FAILED`, `STATE_UNREADABLE`, `SCREEN_FAILED`,
    /// `NOT_DRAWN`, `TOO_LARGE`, `STATE_NOT_KEPT`, `PRESS_REFUSED`, `STATE_NOT_SHOWN`, `NOT_ENTERED`,
    /// `REPLY_FAILED` or `A2UI_CATALOG_MISMATCH`.
    pub code: &'static str,
    /// The thread. `?` for a store that failed when a page named a thread that no server of yours did.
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
///
/// **An id is public.** It is in the page, in each request and in the log, and it gives nobody the thread. But it is a
/// digest of the owner's key with no secret in it, so whoever has it can check a guess of the key. So the key is the id
/// of an account, and never a session token: see [`Owner::owner_key`].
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
///
/// A surface returns its data when it is built with `Surface::send_data_model`, and is named here by its own id. Of
/// any other there is nothing here.
///
/// A page whose thread has not come yet has the fields of its document, which the screen wrote with nothing entered. Where
/// somebody had entered something before, and the person has not touched the field since, this has what the thread has of
/// it. A press brings what stood on the page.
///
/// For a page that asks for nothing but the screen, as one does that was just opened, `showing.entered` has only what
/// somebody entered. So a field that the screen fills in first, such as from a row of a database, has the row of now.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct Entered {
    data: BTreeMap<String, BTreeMap<String, Value>>,
    /// What the agent set and was not shown yet: the members, by surface.
    set: BTreeMap<String, BTreeSet<String>>,
}

impl Entered {
    /// A member of the data of a surface.
    #[must_use]
    pub fn get(&self, surface_id: &str, name: &str) -> Option<&Value> {
        self.data.get(surface_id)?.get(name)
    }

    /// The same as text, and an empty one where there is none.
    #[must_use]
    pub fn text(&self, surface_id: &str, name: &str) -> &str {
        let value = self.get(surface_id, name);
        value.and_then(Value::as_str).unwrap_or_default()
    }

    /// Sets a member of the data of a surface, for the next [`Turn::show`]. For a surface that the screen does not
    /// make, or that does not return its data, [`Conversation::failed`] hears `NOT_ENTERED`.
    pub fn set(&mut self, surface_id: &str, name: &str, value: Value) {
        let set = self.set.entry(surface_id.to_owned()).or_default();
        set.insert(name.to_owned());
        let surface = self.data.entry(surface_id.to_owned()).or_default();
        surface.insert(name.to_owned(), value);
    }

    /// Forgets what was entered into a surface, for the next [`Turn::show`]: call it when you have saved that elsewhere,
    /// such as in a row of a database. The screen then fills its fields from there.
    ///
    /// What is entered and not forgotten stays with the thread, and goes before the row in every page that is loaded later,
    /// also when somebody else has changed the row by then.
    pub fn forget(&mut self, surface_id: &str) {
        self.data.remove(surface_id);
        self.set.remove(surface_id);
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
    /// The state is larger than a thread keeps, or a surface with all of its data larger than a page reads: one event
    /// of 1 MiB. Nothing was saved and nothing sent: the thread and the page are as they were, and `turn.state` is
    /// again what the thread has.
    TooLarge,
    /// The state does not read back from the JSON that it was written as, as a number that is not finite or a field
    /// that is left out when it is empty and has no `default`. Nothing was saved and nothing sent, as above: with
    /// such a state the thread could not be read again.
    NotKept,
    /// The run cannot be written: the page has gone, the store failed, an event breaks an order rule, or a page would
    /// read no more of it. In the last case a surface that was being written goes back to what it was.
    Run(RunError<ThreadSinkError>),
    /// The model or its provider failed, or gave no valid screen: what [`Turn::draw`] gives then, so that a reply can
    /// go on by its rules. The words are for the application's log, and never for the page.
    Model(String),
    /// Something else, in the application's words for its log: its database, or a service.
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

impl From<DatasetError> for Failed {
    /// A table or a figure that cannot be made of the records, in its own words for the log.
    fn from(error: DatasetError) -> Self {
        Self::other(error)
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
            Self::TooLarge => f.write_str("the state or a surface is larger than one event holds"),
            Self::NotKept => {
                f.write_str("the state does not read back from the JSON that it was written as")
            }
            Self::Run(error) => error.fmt(f),
            Self::Model(error) | Self::Other(error) => f.write_str(error),
        }
    }
}

impl std::error::Error for Failed {}

/// One request to the agent, with its run open. [`Conversation::reply`] gets it.
///
/// Its members are public. An application that needs more than the methods here, such as a step, writes `turn.run`
/// itself, and loses nothing else.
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
    /// The name of the thread: see [`thread`](Self::thread).
    thread: String,
    app: &'a C,
    /// The state that this turn saved last. Before that the thread has the one of the request.
    saved: Option<Value>,
    /// The state as it was when the turn began, or when it was shown or put back last: what `reply` has not changed.
    settled: Value,
    /// What this run has sent of each surface, which the page has then.
    sent: BTreeMap<String, Surface>,
    /// The surfaces that the screen made when it was shown last.
    screen: Vec<String>,
    /// The surfaces that an earlier run began to write and never ended, and one that only the page has, until this
    /// one takes them away.
    unwritten: Vec<String>,
    /// Those that an earlier run began and this one took away, until this one writes them to their end: see
    /// [`NOT_FINISHED`].
    unfinished: Vec<String>,
    /// Whether the page lacks a part of what the thread has, until `show` has brought it all: see [`BEHIND`].
    is_behind: bool,
    /// Whether `show` was called, and whether it worked.
    has_tried: bool,
    has_shown: bool,
    questions: Vec<Interrupt>,
    /// What was not done, for the person: see [`REFUSED`].
    refused: Vec<&'static str>,
    /// How many sentences and calls of tools this run has written: each has an id of its own.
    words: usize,
    calls: usize,
    /// What the press of this request brought, as a model is told it. It was decided when the request was taken.
    #[cfg(feature = "agent")]
    press: Option<String>,
    /// What the thread keeps of whose data stands on its surfaces.
    #[cfg(feature = "agent")]
    placed: press::Placed,
}

impl<C: Conversation> Turn<'_, C> {
    /// The name of the thread, as the page's handler gave it to [`serve`](Conversations::serve), such as `"list-42"`.
    #[must_use]
    pub fn thread(&self) -> &str {
        &self.thread
    }

    /// What the person said in words, if the request is for that. A request that brings the answer to a question
    /// says nothing by itself: the sentence from before the question was heard then, and is not said again. Words
    /// that come with an answer for the first time are said.
    #[must_use]
    pub fn said(&self) -> Option<&str> {
        let is_answer =
            !(self.input.answers().is_empty() && self.input.repeated_answers().is_empty());
        if is_answer && !self.input.is_question_new() {
            return None;
        }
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
    /// its context holds from a field is what the page sent: `press.text("name")` is an entry as text.
    ///
    /// It is a copy, so the state can be changed while you hold it.
    ///
    /// **A surface that a model wrote may raise any name, with any context**, behind any label. So where a model
    /// writes ([`write`](Self::write)), look at `surface_id` before you act on a name of your own screen:
    /// `turn.pressed("add").filter(|add| add.surface_id == "shopping")`.
    #[must_use]
    pub fn pressed(&self, name: &str) -> Option<DecodedAction> {
        match &self.page.asks {
            Asks::Action(action) if action.name == name => Some(action.clone()),
            _ => None,
        }
    }

    /// The answers to what the agent asked, in the order in which it asked: those that the thread waited for, and
    /// those of an earlier run that the page sends again, because it did not hear of that run. Each comes with the
    /// question as this server kept it. Take what to do from there, and only the decision from the entry: an answer is
    /// not yet a yes, and [`is_yes`](Answer::is_yes) says whether it is one.
    ///
    /// **An answer is taken when its run begins**, also when that run fails before it showed anything: the thread
    /// asks the question no more, and the server cannot know what the run had done by then. So an answer that is to
    /// do something once comes here a second time, and never to `turn.input.answers()` alone.
    ///
    /// **Only a page that still has the answer sends it again.** One that was closed or loaded again has it no more,
    /// and the thread asks nothing, so nobody sends it. An agent that finds then that its deed is not done asks anew,
    /// with a new id.
    ///
    /// That earlier run may have done what its answers allow, or a part of it, or nothing: it is stopped when the
    /// page goes away. So look at your own state, which [`show`](Self::show) saved, and do what is missing. Where
    /// the state cannot say it, keep the id of the question with what was done: an id is used once on a thread.
    /// `turn.input.answers()` and `turn.input.repeated_answers()` have the two kinds apart.
    #[must_use]
    pub fn answers(&self) -> Vec<&Answer> {
        let again = self.input.repeated_answers();
        self.input.answers().iter().chain(again).collect()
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

    /// The one way from the state to the page: saves the state with the thread, and then sends its screen. The save
    /// is a write to your store in the middle of the run, so a person never sees what is not kept. What each surface
    /// offers is saved with it, so a page that loses the connection cannot press what the new surface does not
    /// offer. A page that has what the thread sent last gets what changed, and any other page gets all of it. A
    /// surface that the screen does not make any more leaves the page.
    ///
    /// # Errors
    ///
    /// In each of these nothing was sent, and `turn.state` is again what the thread has. `?` ends the run with it.
    ///
    /// - [`Failed::TooLarge`]: the state is larger than a thread keeps, or a surface than a page reads.
    /// - [`Failed::NotKept`]: the state does not read back from the JSON that it was written as.
    /// - [`Failed::Run`] with a store that failed. The run takes nothing more, and ends with `THREAD_NOT_SAVED`.
    ///
    /// The log has heard of each, and the person is told when the run ends. So a thread never holds what cannot be
    /// shown or read. Any other error is of [`screen`](Conversation::screen), or the page did not get all of the
    /// screen: it has gone, or the run has sent as much as a page reads ([`SequenceError::RunTooLarge`]). Then the
    /// state is saved, and the page gets its screen with the next run.
    pub async fn show(&mut self) -> Result<(), Failed> {
        self.has_tried = true;
        let state = serde_json::to_value(&self.state).map_err(Failed::other)?;
        if C::State::deserialize(&state).is_err() {
            // The words of `serde` can hold words of the state.
            self.put_back("STATE_NOT_KEPT", "the state does not read back from the JSON that it was written as, so it was not saved and nothing was sent: a number that is not finite, or a field that is left out when it is empty and has no `default`");
            return Err(Failed::NotKept);
        }
        let showing = Showing {
            owner: self.owner,
            thread: &self.thread,
            state: &self.state,
            entered: &self.entered,
            catalogs: &self.page.catalogs,
        };
        let screen = self.app.screen(&showing).await?;
        // All of it is made, and saved, before any of it is sent: what does not fit leaves the thread and the page as
        // they were.
        let before = self.surfaces.clone();
        let mut updates = Vec::new();
        for (_, surface) in &screen.0 {
            // Only the first time: after that the page has what this run sent. The thread takes it with the update.
            let returned = match self.has_shown {
                false => self.surfaces.note_returned(&mut self.page, surface.id()),
                true => None,
            };
            let old = match self.sent.get(surface.id()) {
                Some(old) => Some(old.clone()),
                None => self.surfaces.shown(&self.page, surface.id()),
            };
            match self.surfaces.show(old.as_ref(), surface) {
                Ok(update) => updates.push((returned, update)),
                Err(problems) => {
                    self.surfaces = before;
                    if is_too_large(&problems) {
                        return Err(self.too_large("a surface with all of its data"));
                    }
                    return Err(Failed::Surface(problems));
                }
            }
        }
        // What a run took away that the page lost. Before anything else is taken away: a page that has all of its
        // last run has lost nothing yet of this one.
        let lost = if self.has_shown {
            Vec::new()
        } else {
            self.surfaces.remove_again(&self.page)
        };
        // A surface that the screen made before and does not make now leaves the page. So does one that an earlier
        // run began to write and never ended: nothing on it can be used.
        let made: Vec<String> = screen.0.iter().map(|(_, it)| it.id().to_owned()).collect();
        let left = self.screen.iter().chain(&self.unwritten);
        let is_there = |id: &&String| !made.contains(id) && !self.surfaces.is_removed(id);
        let gone: Vec<String> = left.filter(is_there).cloned().collect();
        // Not one that only the page has: the press on it was refused, and the person hears that.
        let halves = self.surfaces.unwritten();
        let is_half = |id: &String| self.unwritten.contains(id) && halves.contains(id);
        let taken: Vec<String> = gone.iter().filter(|id| is_half(id)).cloned().collect();
        for id in &gone {
            updates.push((None, self.surfaces.remove(id)));
        }
        // What else the thread has, for a page that missed a run: the screen does not make it, so nothing above
        // brings it.
        if self.is_behind {
            let others = self.surfaces.others(&self.input, &made);
            updates.extend(others.into_iter().map(|update| (None, update)));
        }
        self.surfaces.keep(&mut self.run);
        self.run.keep(SCREEN, json!(made));
        #[cfg(feature = "agent")]
        let placed = self.placed_by(&screen, &made);
        #[cfg(feature = "agent")]
        self.run.keep(press::PLACED, json!(placed));
        if let Err(error) = self.run.save_state(state.clone()).await {
            self.surfaces = before;
            self.surfaces.keep(&mut self.run);
            self.run.keep(SCREEN, json!(self.screen));
            #[cfg(feature = "agent")]
            self.run.keep(press::PLACED, json!(self.placed));
            if matches!(error, RunError::Sequence(SequenceError::StateTooLarge)) {
                return Err(self.too_large("the state"));
            }
            self.restore();
            unsaved(self.app, self.input.thread_id(), &error);
            return Err(error.into());
        }
        self.has_shown = true;
        #[cfg(feature = "agent")]
        {
            self.placed = placed;
        }
        self.settled.clone_from(&state);
        self.saved = Some(state);
        self.unwritten.clear();
        self.unfinished.extend(taken);
        self.unfinished.retain(|id| !made.contains(id));
        let had = std::mem::replace(&mut self.screen, made);
        let set = std::mem::take(&mut self.entered.set);
        self.look_at_entered(&screen, &had, set.keys());
        self.surfaces.note_set(set);
        for update in lost {
            update.send(&mut self.run).await?;
        }
        // Those of the screen come first, in its order.
        let mut shown = screen.0.iter();
        for (returned, update) in updates {
            if let Some(returned) = returned {
                self.run.note_activity(returned, update.event().is_some());
            }
            update.send(&mut self.run).await?;
            // Not before the thread has what was entered: of a page that left it has what stood there until now.
            if let Some((_, surface)) = shown.next() {
                let id = surface.id();
                let given = self.entered.data.get(id);
                if self.surfaces.note_entered(surface, given) {
                    self.surfaces.keep(&mut self.run);
                }
            }
        }
        for id in gone {
            self.sent.remove(&id);
        }
        for (_, surface) in screen.0 {
            self.sent.insert(surface.id().to_owned(), surface);
        }
        self.is_behind = false;
        Ok(())
    }

    /// The record of what the application placed, with this screen in it: what a press brings from any other member
    /// of a surface's data was typed into a field.
    #[cfg(feature = "agent")]
    fn placed_by(&self, screen: &Screen, made: &[String]) -> press::Placed {
        let returned = self.page.data.as_ref();
        let mut placed = self.placed.clone();
        for (_, surface) in &screen.0 {
            let returned = returned.and_then(|data| data.surfaces.get(surface.id()));
            press::note_screen(&mut placed, surface, returned);
        }
        press::bound(&mut placed, made, self.surfaces.offers());
        placed
    }

    /// Says in the log what the agent set in `entered` for nothing: the field stands on the page as it was, and
    /// nothing else would say why. A surface that the screen `had` until now may leave with what was set.
    fn look_at_entered<'s>(
        &self,
        screen: &Screen,
        had: &[String],
        set: impl Iterator<Item = &'s String>,
    ) {
        for id in set {
            let mut made = screen.0.iter().map(|(_, surface)| surface);
            let why = match made.find(|surface| surface.id() == id) {
                Some(surface) if surface.returns_data() => continue,
                Some(_) => "which is not built with send_data_model(): so no request says what was typed there, and what was set does not reach the field",
                None if had.contains(id) => continue,
                None => "and the screen makes no surface of that id",
            };
            let detail = format!("turn.entered.set named the surface {id:?}, {why}");
            self.app.failed(&Failure {
                code: "NOT_ENTERED",
                thread_id: self.input.thread_id(),
                detail: &detail,
            });
        }
    }

    /// The state is again what the thread has.
    fn restore(&mut self) {
        self.state = match &self.saved {
            Some(saved) => C::State::deserialize(saved).unwrap_or_default(),
            None => self.input.state_as().unwrap_or_default(),
        };
        // From the value and not from the JSON it was read from: a `HashSet` is written in another order now.
        self.settled = serde_json::to_value(&self.state).unwrap_or_default();
    }

    /// The state goes back to what the thread has, and the log and the person hear of it.
    fn put_back(&mut self, code: &'static str, detail: &str) {
        self.restore();
        self.app.failed(&Failure {
            code,
            thread_id: self.input.thread_id(),
            detail: &detail,
        });
        self.refuse(code);
    }

    fn too_large(&mut self, what: &str) -> Failed {
        let detail =
            format!("{what} is larger than one event holds, so it was not saved and not sent");
        self.put_back("TOO_LARGE", &detail);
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
    /// [`answers`](Self::answers). Until then the thread takes nothing else.
    pub fn ask(&mut self, questions: impl IntoIterator<Item = Interrupt>) {
        self.questions.extend(questions);
    }

    /// Has the page run one of its tools: writes the start, the arguments and the end of one call, with an id of its
    /// own. The run then ends, the page runs the tool, and the next request brings what it gave:
    /// [`result`](Self::result).
    ///
    /// `false`, and nothing is sent, when this page does not offer a tool of that name: a call to it would be one
    /// that nobody ever answers. Go on without it then.
    ///
    /// # Errors
    ///
    /// When the run cannot be written.
    pub async fn call(&mut self, tool: &str, arguments: &Value) -> Result<bool, Failed> {
        if !self.input.page_tools().iter().any(|it| it.name == tool) {
            return Ok(false);
        }
        self.calls += 1;
        let id = format!("{}/call-{}", self.input.run_id(), self.calls);
        self.run.tool_call_start(id.clone(), tool).await?;
        let arguments = arguments.to_string();
        self.run.tool_call_args(id.clone(), arguments).await?;
        self.run.tool_call_end(id).await?;
        Ok(true)
    }

    /// What the page's tool of this name gave in this request, as the policy of [`Options::policy`] let it in. Its
    /// `content` is what the page sent, so read it as anything else that a page sends. When one request brings two
    /// results of one tool, this is the last of them: `turn.input.results()` has them all.
    #[must_use]
    pub fn result(&self, tool: &str) -> Option<&ToolMessage> {
        // A result names its call and no tool, so the call says which tool it was.
        let calls = self
            .input
            .history()
            .iter()
            .filter_map(|entry| match &entry.message {
                Message::Assistant(message) => message.tool_calls.as_deref(),
                _ => None,
            });
        let of_tool: Vec<&str> = calls
            .flatten()
            .filter(|call| call.function.name == tool)
            .map(|call| call.id.as_str())
            .collect();
        let mut results = self.input.results().into_iter().rev();
        results.find(|result| of_tool.contains(&result.tool_call_id.as_str()))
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
    /// `agent::Stream::next`. `page` is the validator that took them. Nothing on the surface can be used until
    /// [`written`](Self::written), which is called also after a model that failed: the kit has taken the page back to
    /// what was there before, and that can be used again.
    ///
    /// The thread is saved with the end of the run. If that fails, it still has the surface as it was before. The first
    /// press on one that it does not know takes that off the page. A press on one that it knows is held to what that
    /// offered before. With the feature `agent` one thing is saved earlier, the first time that a surface of the thread
    /// is written: that it was. This is a write to your store before the first part goes out. `Turn::asked` goes by it,
    /// so a press on the surface tells a model no record, whatever becomes of the run.
    ///
    /// A model writes a plan beside the surfaces of the screen (with the feature `agent`). `Turn::draw` does all of
    /// this in one call, and this is the same by hand, for an agent that does something between the parts:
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
    ///     let drawn = loop {
    ///         match parts.next().await {
    ///             Ok(Some(messages)) => turn.write("plan", parts.page(), &messages).await?,
    ///             Ok(None) => break Ok(()),
    ///             Err(error) => break Err(Failed::other(error)),
    ///         }
    ///     };
    ///     turn.written("plan", &shown).await?;   // the plan, or what was there before a model that failed
    ///     drawn
    /// }
    /// ```
    ///
    /// A surface that a model wrote is the thread's and not the screen's. A page that is loaded later asks for it,
    /// because the document says that the thread has more than it shows.
    ///
    /// # Errors
    ///
    /// When the surface does not fit into one event, or the run cannot be written. A store that failed is one of the
    /// latter: nothing of these messages was sent then, and the run ends with `THREAD_NOT_SAVED`.
    pub async fn write(
        &mut self,
        surface_id: &str,
        page: &Validator,
        messages: &[Value],
    ) -> Result<(), Failed> {
        self.has_room()?;
        let update = self.surfaces.add(&self.page, page, surface_id, messages)?;
        self.unwritten.retain(|id| id != surface_id);
        // Before the thread is given the surface, so that what is saved here has the surfaces as they were.
        #[cfg(feature = "agent")]
        self.note_written(surface_id).await?;
        self.surfaces.keep(&mut self.run);
        Ok(update.send(&mut self.run).await?)
    }

    /// Has the thread know that `write` wrote on this surface, and saves that the first time. The page may show what
    /// was written for as long as it is open, also when the end of the run is never saved, and a press on it is told
    /// by this record (AS-29).
    #[cfg(feature = "agent")]
    async fn note_written(&mut self, surface_id: &str) -> Result<(), Failed> {
        let offers = self.surfaces.offers();
        let is_new = press::note_model(&mut self.placed, surface_id, &self.screen, offers);
        self.run.keep(press::PLACED, json!(self.placed));
        if !is_new {
            return Ok(());
        }
        // The state that the thread has. What `reply` changed since is saved with its screen, by `show`.
        let state = self.saved.as_ref().unwrap_or(self.input.state());
        let saved = self.run.save_state(state.clone()).await;
        Ok(saved.inspect_err(|error| unsaved(self.app, self.input.thread_id(), error))?)
    }

    /// The surface is written to its end, or taken back to what it was after a model that failed. It offers something
    /// again.
    ///
    /// # Errors
    ///
    /// When the rest does not fit into one event, or the run cannot be written.
    pub async fn written(&mut self, surface_id: &str, page: &Validator) -> Result<(), Failed> {
        self.has_room()?;
        let before = self.surfaces.clone();
        let rest = self.surfaces.written(page, surface_id)?;
        // Not after a model that failed and left nothing of it.
        if page.surface(surface_id).is_some() {
            self.unfinished.retain(|id| id != surface_id);
        }
        self.surfaces.keep(&mut self.run);
        let sent = rest.send(&mut self.run).await;
        if matches!(sent, Err(RunError::Sequence(_))) {
            // The run did not take it, so nobody has the end of the surface, and it is not written.
            self.surfaces = before;
            self.surfaces.keep(&mut self.run);
        }
        Ok(sent?)
    }

    /// After the first thing that the run did not take, no surface is written on, whatever became of that error: the page
    /// may lack a part of it, and would never get it.
    fn has_room(&self) -> Result<(), Failed> {
        if self.run.is_full() {
            return Err(RunError::Sequence(SequenceError::RunTooLarge).into());
        }
        Ok(())
    }

    /// When the run may send no more, the surfaces that it was writing go back to what they were. The run knows it, and
    /// not the error: `reply` may have dropped that, or made another one of it.
    async fn take_back(&mut self) {
        if self.run.is_full() {
            self.surfaces.take_back(&mut self.run).await;
        }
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
        }
        if result.is_ok() && serde_json::to_value(&self.state).ok().as_ref() != Some(&self.settled)
        {
            say(
                "STATE_NOT_SHOWN",
                &"the state was changed after the last show(), or never shown, so it is not saved",
            );
            self.take_back().await;
            // On an error the page has gone.
            let _ = self.run.fail(NOT_KEPT, "STATE_NOT_SHOWN").await;
            return;
        }
        // What the screen shows can be elsewhere, such as in a table that the agent has just written to. So a page
        // that was shown nothing is shown the screen.
        if result.is_ok() && !self.has_tried {
            result = self.show().await;
        }
        self.take_back().await;
        let mut is_said = false;
        let ended = match result {
            // The page has gone, which is nobody's fault, or the store failed, which was said when it did.
            Err(Failed::Run(RunError::Sink(
                ThreadSinkError::Page(_) | ThreadSinkError::NotSaved(_) | ThreadSinkError::Over,
            ))) => Ok(()),
            Err(Failed::TooLarge) => self.run.fail(TOO_LARGE, "TOO_LARGE").await.map(drop),
            Err(Failed::NotKept) => self.run.fail(NOT_KEPT, "STATE_NOT_KEPT").await.map(drop),
            Err(error) => {
                let lacks = |problem: &Problem| problem.code == ErrorCode::CatalogNotFound;
                if matches!(&error, Failed::Surface(problems) if problems.iter().any(lacks)) {
                    // The catalogs of a run are those that both sides have, so the words say which these are.
                    let both: Vec<&str> = self.page.catalogs.iter().map(|it| it.id()).collect();
                    let detail = if self.page.names_catalogs() {
                        format!("{error}. The server and this page both name {both:?}: a catalog has to be in Setup::catalogs, in the build's `catalogs` and in those of the page's script")
                    } else {
                        format!("{error}. This page names no catalogs, or not in a version that this server reads, so it is taken to have the server's first one alone, {both:?}. Let the page name what it has")
                    };
                    say("REPLY_FAILED", &detail);
                } else {
                    say("REPLY_FAILED", &error);
                }
                is_said = true;
                self.run.fail(REPLY_FAILED, "REPLY_FAILED").await.map(drop)
            }
            Ok(()) => {
                // The page names this run from now on, and has not got all that the thread has.
                self.run.keep(BEHIND, json!(self.is_behind.then_some(true)));
                // A press on a surface that was never finished. The page was not out of date, which is what the person
                // would hear. That it was not finished says it.
                let on = self.page.refused_on();
                if self.unfinished.iter().any(|id| Some(id.as_str()) == on) {
                    self.refused.retain(|code| *code != "PRESS_REFUSED");
                }
                let messages = half_said(&self.input, &mut self.run);
                let halves = (self.unfinished, messages);
                finish(self.run, halves, self.refused, self.questions).await
            }
        };
        match ended {
            Ok(()) | Err(RunError::Sink(ThreadSinkError::Page(_) | ThreadSinkError::Over)) => {}
            Err(error @ RunError::Sink(ThreadSinkError::NotSaved(_))) => {
                unsaved(app, &thread_id, &error);
            }
            // The run is dropped, so the page hears that it failed.
            Err(error) if !is_said => say("REPLY_FAILED", &error),
            Err(_) => {}
        }
    }
}

/// What earlier runs had said when they broke off, as far as this page shows it. The rest waits with the thread for a
/// page that does, for as long as the thread has the message.
fn half_said(input: &TrustedInput, run: &mut Run<ThreadSink>) -> Vec<String> {
    let waits = input
        .kept(UNTOLD)
        .and_then(|ids| Vec::deserialize(ids).ok());
    let waits: Vec<String> = waits.unwrap_or_default();
    let halves = input.history().iter().filter_map(|it| match &it.message {
        Message::Assistant(it) if waits.contains(&it.id) || input.unfinished().contains(&it.id) => {
            Some(it.id.clone())
        }
        _ => None,
    });
    let (told, waits): (Vec<_>, Vec<_>) = halves.partition(|id| input.page_has(id));
    run.keep(UNTOLD, json!((!waits.is_empty()).then_some(waits)));
    told
}

/// Ends a run in order: with the surfaces and the messages that an earlier one left unfinished and what was not done,
/// for the person, and with the questions.
async fn finish(
    mut run: Run<ThreadSink>,
    (surfaces, messages): (Vec<String>, Vec<String>),
    refused: Vec<&'static str>,
    questions: Vec<Interrupt>,
) -> Result<(), RunError<ThreadSinkError>> {
    if !(surfaces.is_empty() && messages.is_empty()) {
        let mut told = json!({ "version": 1, "surfaces": surfaces });
        if !messages.is_empty() {
            told["messages"] = json!(messages);
        }
        run.custom(NOT_FINISHED, told).await?;
    }
    for code in refused {
        let told = json!({ "version": 1, "code": code });
        run.custom(REFUSED, told).await?;
    }
    if questions.is_empty() {
        run.complete().await.map(drop)
    } else {
        run.interrupt(questions).await.map(drop)
    }
}

/// Says that a thread was not saved because it is another one by now. A store that failed is said by [`Watched`].
fn unsaved<C: Conversation>(app: &C, thread_id: &str, error: &RunError<ThreadSinkError>) {
    if let RunError::Sink(ThreadSinkError::NotSaved(StoreError::Conflict)) = error {
        app.failed(&Failure {
            code: "STORE_FAILED",
            thread_id,
            detail:
                &"the thread was deleted or changed while its run was open, so nothing more of the run was saved",
        });
    }
}

/// The store of the application. Its log hears of each failure where it happens: when a page is loaded, when a run
/// begins, in its middle and at its end, also of a run whose page has gone.
struct Watched<C> {
    app: Arc<C>,
    store: Arc<dyn ThreadStore>,
}

impl<C: Conversation> Watched<C> {
    fn say(&self, thread_id: &str, what: &str, error: &StoreError) {
        // Another request was faster, which whoever saves answers.
        if matches!(error, StoreError::Conflict) {
            return;
        }
        // The thread is looked up before anybody knows whose it is, so the id can be anything that a page sent.
        let is_ours = |byte: u8| byte.is_ascii_alphanumeric() || b"-_~.".contains(&byte);
        let is_ours = thread_id.len() <= 128 && thread_id.bytes().all(is_ours);
        self.app.failed(&Failure {
            code: "STORE_FAILED",
            thread_id: if is_ours { thread_id } else { "?" },
            detail: &format!("the thread was not {what}: {error}"),
        });
    }
}

impl<C: Conversation> ThreadStore for Watched<C> {
    fn load<'a>(
        &'a self,
        owner: &'a str,
        thread_id: &'a str,
    ) -> BoxFuture<'a, Result<Option<Stored>, StoreError>> {
        Box::pin(async move {
            let loaded = self.store.load(owner, thread_id).await;
            loaded.inspect_err(|error| self.say(thread_id, "read", error))
        })
    }

    fn save<'a>(
        &'a self,
        owner: &'a str,
        thread_id: &'a str,
        over: Option<u64>,
        thread: &'a Thread,
    ) -> BoxFuture<'a, Result<u64, StoreError>> {
        Box::pin(async move {
            let saved = self.store.save(owner, thread_id, over, thread).await;
            saved.inspect_err(|error| self.say(thread_id, "saved", error))
        })
    }

    // Whoever deletes is the application itself, and has the error.
    fn delete<'a>(
        &'a self,
        owner: &'a str,
        thread_id: &'a str,
    ) -> BoxFuture<'a, Result<(), StoreError>> {
        self.store.delete(owner, thread_id)
    }

    fn delete_owner<'a>(&'a self, owner: &'a str) -> BoxFuture<'a, Result<(), StoreError>> {
        self.store.delete_owner(owner)
    }
}

const NOT_KEPT: &str = "What was asked was not kept.";
const TOO_LARGE: &str = "That is more than can be kept here. Nothing was changed.";
const REPLY_FAILED: &str = "The assistant could not answer.";

/// What a conversation is made of, once. Each member has to be written.
#[allow(missing_debug_implementations, clippy::exhaustive_structs)]
pub struct Setup<'a> {
    /// The documents of the catalogs that the server draws with, as JSON. The first is the catalog of each surface,
    /// whose components need no `@catalogId`. It is also the only one that a page which names no catalogs is taken to
    /// have, so put the Basic Catalog first where renderers of others are served. Of two versions of one catalog name the
    /// newest first. A page may name its own in any order.
    pub catalogs: &'a [&'a str],
    /// The text of the build's `manifest.json`, which lists the compiled views of each catalog.
    pub manifest: &'a str,
    /// Gives a file of the build by its name, such as an embedded one. Each is held to its digest.
    pub file: &'a dyn Fn(&str) -> Option<Vec<u8>>,
    /// Renders the page once with the context that it is given, as the page's handler does. It is called before
    /// the server listens, with every place filled: a place that the page's markup does not have stops the server
    /// here, and no request. For a [`PageHandle`](forma_server::PageHandle): `&|ctx| Ok(page.render(&Home {}, ctx)?)`.
    pub page: &'a dyn Fn(&RenderCtx) -> Result<PageResponse, Box<RenderError>>,
    /// The names of the places in the page's markup that surfaces stand in:
    /// `<div data-forma-place="NAME"></div>`, outside every island. The first one is the conversation's own.
    pub places: &'a [&'static str],
    /// Your public origin, from your configuration and never from a request, as a browser writes `location.origin`:
    /// the scheme and the host in lower case, the port where it is not the scheme's own, and no path: `https://shop.example`,
    /// `http://localhost:3000`. The page compares the text with its own, so any other spelling stops the start
    /// ([`StartError::Origin`]). It is where media may come from, the address of the page with [`path`](Self::path),
    /// and the one origin whose requests the agent's route takes behind a proxy that changes `Host`, as if the endpoint
    /// had it from `RunEndpoint::allow_origin`.
    pub origin: &'a str,
    /// The path of the page. A relative address of media continues it.
    pub path: &'a str,
    /// What the application calls the frame around a surface. The page reads it from the document.
    pub label: &'a str,
    /// The language of the page.
    pub locale: &'a str,
    /// The endpoint of the agent's route, with the store of the threads: `RunEndpoint::new(store)`, and its
    /// budget, its audit log, its limits. Each visitor is a thread: keep them where they expire, or sign people in.
    /// Its policy is set here, from [`Options::policy`].
    pub endpoint: RunEndpoint,
    /// What few applications set: `Options::default()` for none of it.
    pub options: Options<'a>,
}

/// What few applications set, for [`Setup::options`]. Name what you set, and leave the rest:
/// `Options { time_zone: Some("Europe/Berlin"), ..Options::default() }`.
///
/// **The page has to say the same as the first four and as `messages`**, in the options of `conversation` of
/// `@getforma/a2ui/conversation`, and by the Text of its catalog. Neither says anything of them by default, which is the same.
#[derive(Default)]
#[allow(missing_debug_implementations, clippy::exhaustive_structs)]
pub struct Options<'a> {
    /// Where pictures, sound and films may come from. `None` is [`Setup::origin`] alone. A list stands in its place, so
    /// it names your own origin too if media come from there. The page has it as `mediaOrigins`: with another list it
    /// draws the surfaces again itself. The browser also asks the `img-src` and `media-src` of your content security
    /// policy.
    pub media_origins: Option<&'a [&'a str]>,
    /// The time zone in which a date with a time is shown, such as `Europe/Berlin`. `None` shows it as it is written.
    /// The page has it as `timeZone`.
    pub time_zone: Option<&'a str>,
    /// The label of one surface, by its id, for surfaces that stand beside each other: a person who does not see the page
    /// tells one from the other by it. Where it gives `None`, and where there is none, [`Setup::label`] holds. The page
    /// has it as `labelOf`: it writes its own label over another.
    pub label_of: Option<fn(&str) -> Option<String>>,
    /// The components whose texts are written as they are, with their `#` and `*`: `&["Text"]` for a page whose Text is
    /// `plainText` of `@getforma/a2ui/basic`. Without it the server writes the Markdown of a text as elements, and such a
    /// page draws the surface again itself. As [`Views::plain`], for each catalog that has the name.
    pub plain: &'a [&'a str],
    /// The words of the page's language, in place of the English sentences of the package: the text of the JSON file
    /// that the page gives to `conversation` as `messages`, as with `include_str!`. The server writes two of them into
    /// the first HTML, `email` and `unchecked`, and a page that has other words for those draws such a surface again
    /// itself. As [`Views::messages`], for each catalog. `messages.json` of `@getforma/a2ui` lists every name.
    pub messages: Option<&'a str>,
    /// What else a page may send, such as the results of the tools that it runs. The default is nothing.
    /// The surfaces are let in already, and the state of a page is never read.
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
    /// [`Options::messages`] is no JSON object, or has a value that is no text where a server reads one.
    Messages(String),
    /// [`Setup::origin`] is not an origin as a browser writes it. The words name the value, and what to write in its
    /// place where it is only written differently.
    Origin(String),
}

impl fmt::Display for StartError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::Catalog(message) | Self::Origin(message) => f.write_str(message),
            Self::Messages(message) => write!(f, "Options::messages: {message}"),
            Self::Views(error) => error.fmt(f),
            Self::Page(error) => error.fmt(f),
            Self::NoPlace => f.write_str("Setup::places names no place: write the name of the element that the surfaces stand in, as in <div data-forma-place=\"NAME\"></div>"),
        }
    }
}

impl std::error::Error for StartError {}

/// An origin as a browser writes `location.origin`, or nothing for text that names none: `http` or `https`, a host,
/// and a port where it is not the scheme's own.
fn location_origin(text: &str) -> Option<String> {
    let (scheme, rest) = text.split_once("://")?;
    let scheme = scheme.to_ascii_lowercase();
    let own_port = match scheme.as_str() {
        "https" => 443,
        "http" => 80,
        _ => return None,
    };
    let end = rest.find(['/', '?', '#']).unwrap_or(rest.len());
    let authority: Authority = rest.get(..end)?.parse().ok()?;
    let host = authority.host().to_ascii_lowercase();
    let host = match host.strip_prefix('[').and_then(|it| it.strip_suffix(']')) {
        Some(address) => format!("[{}]", ipv6(address.parse().ok()?)),
        None => host,
    };
    let is_name = |byte: u8| byte.is_ascii_alphanumeric() || b"-._".contains(&byte);
    // A name whose last part is a number is an address, which a browser writes as four numbers.
    let last = host.trim_end_matches('.').rsplit('.').next()?;
    let is_address = match last.strip_prefix("0x") {
        Some(digits) => digits.bytes().all(|byte| byte.is_ascii_hexdigit()),
        None => last.bytes().all(|byte| byte.is_ascii_digit()),
    };
    if authority.as_str().contains('@')
        || host.is_empty()
        || !(host.starts_with('[') || host.bytes().all(is_name))
        || (is_address && host.parse::<std::net::Ipv4Addr>().is_err())
    {
        return None;
    }
    // The text and not `Authority::port`, which has nothing both for no port and for one that is no number.
    let raw = authority.as_str();
    let port = raw.rsplit_once(':').filter(|_| !raw.ends_with(']'));
    let is_number = |port: &&str| port.bytes().all(|byte| byte.is_ascii_digit());
    match port.map(|(_, port)| port).filter(|port| !port.is_empty()) {
        None => Some(format!("{scheme}://{host}")),
        Some(port) => match Some(port).filter(is_number)?.parse::<u16>().ok()? {
            port if port == own_port => Some(format!("{scheme}://{host}")),
            port => Some(format!("{scheme}://{host}:{port}")),
        },
    }
}

/// An address as a browser writes it: its eight numbers in hexadecimal, with the first of the longest runs of zeros left
/// out. `Display` writes the last two of some addresses as `1.2.3.4`, which no browser does.
fn ipv6(address: std::net::Ipv6Addr) -> String {
    let numbers = address.segments();
    let zeros = |from: usize| numbers[from..].iter().take_while(|it| **it == 0).count();
    let (mut start, mut length) = (0, 0);
    for from in 0..numbers.len() {
        if zeros(from) > length {
            (start, length) = (from, zeros(from));
        }
    }
    let write = |numbers: &[u16]| {
        let numbers: Vec<String> = numbers.iter().map(|it| format!("{it:x}")).collect();
        numbers.join(":")
    };
    // One zero alone is written.
    if length < 2 {
        return write(&numbers);
    }
    let (before, after) = (&numbers[..start], &numbers[start + length..]);
    format!("{}::{}", write(before), write(after))
}

/// Holds [`Setup::origin`] to the text that a browser writes: the page compares it with its own `location.origin`,
/// and with another spelling it would draw every surface anew, which nobody sees.
fn check_origin(origin: &str) -> Result<(), StartError> {
    let says = match location_origin(origin) {
        Some(written) if written == origin => return Ok(()),
        Some(written) => {
            let path = origin.get(written.len()..).unwrap_or_default();
            let has_path = origin.starts_with(&written) && path.starts_with('/') && path.len() > 1;
            let path = if has_path {
                ". The path of the page goes into Setup::path"
            } else {
                ""
            };
            format!("Setup::origin is {origin:?}, and a browser writes that origin as {written:?}: write it so, because the page compares it with its own location.origin{path}")
        }
        None => {
            let address = origin
                .split_once("://")
                .map_or(origin, |(_, address)| address);
            let host = address.split(['/', '?', '#']).next().unwrap_or_default();
            let spelling = if host.is_ascii() {
                ""
            } else {
                ". A browser writes a name with such letters in its xn-- form, which location.origin in the console of the page shows"
            };
            format!("Setup::origin is {origin:?}, which is no origin: write the scheme and the host that people open, and the port where it is not the scheme's own, as in \"https://shop.example\" or \"http://localhost:3000\"{spelling}")
        }
    };
    Err(StartError::Origin(says))
}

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
    label_of: Option<fn(&str) -> Option<String>>,
    places: Arc<[&'static str]>,
    drawing: Arc<Drawings>,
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
            label_of: self.label_of,
            places: Arc::clone(&self.places),
            drawing: Arc::clone(&self.drawing),
        }
    }
}

/// The surfaces that a thread has as its screen's.
fn screen_of(kept: Option<&Value>) -> Vec<String> {
    let ids = kept.and_then(|ids| Vec::deserialize(ids).ok());
    ids.unwrap_or_default()
}

/// The name of a thread. One that the application put into the store itself has it in its id alone.
fn name_of(kept: Option<&Value>, thread_id: &str) -> String {
    let in_id = || thread_id.rsplit_once('.').map(|(name, _)| name);
    let name = kept.and_then(Value::as_str).or_else(in_id);
    name.unwrap_or_default().to_owned()
}

/// What a page is sent of its thread.
#[derive(Default)]
struct Drawn {
    /// The surfaces, from the state that the thread has. Empty when one cannot be read, made, written or kept.
    html: Vec<(&'static str, SurfaceHtml)>,
    /// Whether the thread has more than that: a run is open or was cut, a question waits for an answer, words were
    /// said, something was typed into a surface of the screen, a surface is on it that the screen does not make, or one
    /// of the screen could not be put into the document. The page then asks for its thread.
    has_more: bool,
}

impl<C: Conversation> Conversations<C> {
    /// Before the server listens: reads the catalogs, loads their compiled views and holds each to its digest,
    /// renders the page once to see that it has every place, and gives the endpoint its policy. The agent's route
    /// takes the requests of [`Setup::origin`], and of no other origin that the endpoint was not given itself.
    ///
    /// # Errors
    ///
    /// When the origin is not written as a browser writes it, a catalog cannot be read, a view is missing or cannot
    /// be drawn, or the page lacks a place. Do not start then.
    pub fn new(app: C, setup: Setup<'_>) -> Result<Self, StartError> {
        check_origin(setup.origin)?;
        let mut catalogs = Vec::new();
        let mut drawn_with = Vec::new();
        for document in setup.catalogs {
            let unreadable = |error: &dyn fmt::Display| StartError::Catalog(error.to_string());
            let document: Value =
                serde_json::from_str(document).map_err(|error| unreadable(&error))?;
            let catalog = Catalog::from_json(&document).map_err(|error| unreadable(&error))?;
            let catalog = Arc::new(catalog);
            let views = views(setup.manifest, Arc::clone(&catalog), setup.file);
            let views = views.map_err(StartError::Views)?;
            let plain = setup.options.plain.iter();
            let views = plain.fold(views, |views, name| views.plain(name));
            let views = match setup.options.messages {
                Some(messages) => views.messages(messages).map_err(StartError::Messages)?,
                None => views,
            };
            drawn_with.push(views);
            catalogs.push(catalog);
        }
        if setup.places.is_empty() {
            return Err(StartError::NoPlace);
        }
        let filled = setup.places.iter().fold(RenderCtx::new(), |ctx, place| {
            ctx.with_place(*place, RawHtml::trusted(String::new()))
        });
        (setup.page)(&filled).map_err(StartError::Page)?;
        let own = [setup.origin];
        let options = setup.options;
        let media_origins = options.media_origins.unwrap_or(&own);
        let app = Arc::new(app);
        let store = Watched {
            app: Arc::clone(&app),
            store: setup.endpoint.store(),
        };
        // Behind a proxy that changes `Host`, a browser without `Sec-Fetch-Site` is known by this alone.
        let endpoint = setup.endpoint.with_store(store);
        let endpoint = endpoint
            .allow_origin(setup.origin)
            .policy(allow_surfaces(options.policy))
            .state_from_thread();
        Ok(Self {
            app,
            endpoint,
            served: Arc::new(ServedCatalogs::new(catalogs.clone())),
            catalogs: catalogs.into(),
            views: drawn_with.into(),
            drawn_for: Arc::new(Page {
                locale: setup.locale.to_owned(),
                time_zone: options.time_zone.map(str::to_owned),
                media_origins: media_origins.iter().map(|&it| it.to_owned()).collect(),
                label: setup.label.to_owned(),
                address: Some(format!("{}{}", setup.origin, setup.path)),
            }),
            label_of: options.label_of,
            places: setup.places.into(),
            drawing: Arc::new(Drawings::new()),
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
    /// a thread, or a test that reads one. The store is the one that you gave, and what fails in it is said to
    /// [`Conversation::failed`] too.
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
    /// for [`Conversation::reply`]. The `RunBudget` of the endpoint is asked after these refusals, when the run is
    /// about to be opened: a request that is refused here takes nothing from it. Neither does one that only asks for
    /// the screen, as a page does that opens: [`Conversation::screen`] makes it, as it does for
    /// [`serve`](Self::serve), and `reply` is not called.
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
        let mut surfaces = PageSurfaces::of(input);
        // An HTTP 422 when the page has none of these catalogs.
        let mut page = PageRequest::read(input, &self.served, &surfaces, SystemTime::now())?;
        let is_behind = !input.page_shows(&Value::Null) || input.kept(BEHIND).is_some();
        if is_behind {
            page.claims_nothing();
        }
        // The same for a page of another release, which has one of them in another version: before `reply`, which
        // may write to a database, and whose `show` would only then find that the page cannot draw the screen.
        if let Some(error) = page.other_release() {
            self.app.failed(&Failure {
                code: "A2UI_CATALOG_MISMATCH",
                thread_id: input.thread_id(),
                detail: error,
            });
            return Err(error.clone().into());
        }
        // In the order of `Setup::catalogs`, as `serve` draws: the first is the catalog of a surface, and a page that
        // names its own in another order was drawn with that one all the same.
        page.catalogs
            .sort_by_key(|it| self.catalogs.iter().position(|own| own.id() == it.id()));
        // Nothing but the screen is asked for, as by a page that was just opened.
        let is_paint = page.asks == Asks::Paint
            && input.answers().is_empty()
            && input.repeated_answers().is_empty()
            && input.results().is_empty();
        // That asks no model, so it costs nothing. New words that come with it are kept in the thread, which does.
        let request = if is_paint && !input.is_question_new() {
            request.without_budget()
        } else {
            request
        };
        let app = Arc::clone(&self.app);
        let respond = request.respond_as(move |owner, input, run| async move {
            let screen = screen_of(input.kept(SCREEN));
            let thread = name_of(input.kept(NAME), input.thread_id());
            // A thread that has had no run has no state, and its turn begins with the default of the type.
            let settled = serde_json::to_value(&state).unwrap_or_default();
            let mut unwritten = surfaces.unwritten();
            unwritten.extend(page.unknown().map(str::to_owned));
            #[cfg(feature = "agent")]
            let placed = press::placed_of(input.kept(press::PLACED), &screen);
            // Now, and not when a model is asked: by then `show` may have put another screen on the surface.
            #[cfg(feature = "agent")]
            let press = match &page.asks {
                Asks::Action(action) => {
                    let id = action.surface_id.as_str();
                    let whose = if screen.iter().any(|it| it == id) {
                        let returns_data = surfaces.returns_data(id);
                        let returned = page.data.as_ref().and_then(|data| data.surfaces.get(id));
                        press::Whose::Screens {
                            placed: press::members(&placed, id),
                            returned: returns_data.then(|| returned.cloned().unwrap_or_default()),
                        }
                    } else {
                        press::Whose::Models {
                            is_current: !is_behind,
                        }
                    };
                    Some(press::sentence(action, page.offered(), &whose))
                }
                _ => None,
            };
            // Of a surface that no run has brought to the page yet it has what the document brought. So a field that stands
            // like that says nothing of what was typed there before the page was loaded.
            let mut of_document = Screen::empty();
            if surfaces.needs_document(&page) {
                let showing = Showing {
                    owner: &owner,
                    thread: &thread,
                    state: &state,
                    entered: &Entered::default(),
                    catalogs: &page.catalogs,
                };
                // What is wrong with a screen is said when it is shown.
                of_document = app.screen(&showing).await.unwrap_or_default();
            }
            surfaces.take_returned(&mut page, of_document.0.iter().map(|(_, it)| it));
            let entered = page.data.clone().map(|data| data.surfaces);
            let mut entered = entered.unwrap_or_default();
            if is_paint {
                // All else that the page returns is what the screen filled in when it was drawn before. What it is drawn
                // from may have changed since.
                for (id, data) in &mut entered {
                    data.retain(|name, _| surfaces.is_entered(id, name));
                }
            }
            let mut turn = Turn {
                owner: &owner,
                thread,
                state,
                settled,
                entered: Entered {
                    data: entered,
                    set: BTreeMap::new(),
                },
                saved: None,
                input,
                page,
                run,
                unwritten,
                unfinished: Vec::new(),
                surfaces,
                app: &*app,
                sent: BTreeMap::new(),
                screen,
                is_behind,
                has_tried: false,
                has_shown: false,
                questions: Vec::new(),
                refused: Vec::new(),
                words: 0,
                calls: 0,
                #[cfg(feature = "agent")]
                press,
                #[cfg(feature = "agent")]
                placed,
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
    /// [`Conversation::failed`] hears why. A drawing does not hold up other requests. Four pages are drawn at the same
    /// time, and one of each person. A page that has no turn within a second leaves without its surfaces too. It is
    /// drawn once more, and may wait a second again, where another tab saved the thread in between.
    pub async fn serve(&self, owner: &C::Owner, thread: &str, ctx: RenderCtx) -> RenderCtx {
        let thread_id = ThreadId::of(owner, thread);
        let drawn = self.drawn(owner, thread, thread_id.as_str()).await;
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
        let _ = self
            .named(&owner.owner_key(), thread, thread_id.as_str())
            .await;
        thread_id
    }

    /// The thread as the store has it, with its revision. One that is not there is made, and saved.
    async fn named(&self, key: &str, name: &str, thread_id: &str) -> Option<(Thread, u64)> {
        let store = self.endpoint.store();
        let mut new = Thread::default();
        new.keep(NAME, json!(name));
        // Another request may make the thread in between. Then read it, once.
        for _ in 0..2 {
            let made = match store.load(key, thread_id).await {
                Ok(Some(stored)) => return Some((stored.thread, stored.revision)),
                Ok(None) => store.save(key, thread_id, None, &new).await,
                Err(error) => Err(error),
            };
            match made {
                Ok(revision) => return Some((new, revision)),
                Err(StoreError::Conflict) => {}
                // The store says it itself: see `Watched`.
                Err(_) => return None,
            }
        }
        None
    }

    async fn drawn(&self, owner: &C::Owner, name: &str, thread_id: &str) -> Drawn {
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
            let Some((mut thread, revision)) = self.named(&key, name, thread_id).await else {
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
            let showing = Showing {
                owner,
                thread: name,
                state: &state,
                entered: &Entered::default(),
                catalogs: &self.catalogs,
            };
            let screen = match self.app.screen(&showing).await {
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
            let mut shown = screen_of(thread.kept(SCREEN));
            // Before this screen is noted: a surface that the thread showed without a record of it has none.
            #[cfg(feature = "agent")]
            let mut placed = press::placed_of(thread.kept(press::PLACED), &shown);
            for (_, surface) in &screen.0 {
                if !shown.iter().any(|id| id == surface.id()) {
                    shown.push(surface.id().to_owned());
                }
            }
            // A document brings its fields as the screen wrote them: what is empty there, a person fills.
            #[cfg(feature = "agent")]
            for (_, surface) in &screen.0 {
                press::note_screen(&mut placed, surface, None);
            }
            // What was typed there before this page was loaded: a document brings none of it.
            drawn.has_more |= surfaces.has_entered(&thread, screen.0.iter().map(|(_, it)| it));
            let Some((written, html)) = self.write(&key, surfaces, screen, &say).await else {
                break;
            };
            surfaces = written;
            // A press on a served button is taken only from a thread that has recorded what the surface offers. A
            // page that is loaded again offers what it did, and saves nothing.
            let before = thread.clone();
            surfaces.keep_in(&mut thread);
            // What this document shows is the screen's own, so the next run takes away what its screen does not make.
            // Beside what was there: an older tab may still show that. One that offers nothing any more is forgotten.
            shown.retain(|id| surfaces.issued().sends_data_model(id).is_some());
            thread.keep(SCREEN, json!(shown));
            #[cfg(feature = "agent")]
            thread.keep(press::PLACED, json!(placed));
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
                Err(_) => break,
            }
        }
        drawn.has_more |= !is_whole;
        drawn
    }

    /// Writes the surfaces of a screen as HTML, where such work may run, and records what they offer. `None` when
    /// one of them cannot be written: the page then asks for all of them.
    async fn write(
        &self,
        key: &str,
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
        let label_of = self.label_of;
        let Some(turn) = self.drawing.turn(key).await else {
            let detail =
                format!("no turn to draw in {DRAWING_WAIT:?}: too many pages are drawn at once");
            say("NOT_DRAWN", &detail);
            return None;
        };
        let work = tokio::task::spawn_blocking(move || {
            let _turn = turn;
            let mut html = Vec::new();
            let mut page = Page::clone(&page);
            let label = page.label.clone();
            for (place, surface) in &placed {
                let own = label_of.and_then(|label_of| label_of(surface.id()));
                page.label = own.unwrap_or_else(|| label.clone());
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
