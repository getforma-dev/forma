//! The run request as an Axum extractor.

use std::collections::BTreeSet;
use std::fmt;
use std::future::{poll_fn, Future};
use std::panic::{catch_unwind, AssertUnwindSafe};
use std::pin::pin;
use std::sync::Arc;
use std::task::Poll;
use std::time::SystemTime;

use axum::body::Body;
use axum::extract::{FromRef, FromRequest, FromRequestParts, Request};
use axum::http::request::Parts;
use axum::http::uri::Authority;
use axum::http::{header, HeaderMap, HeaderName, Method, StatusCode};
use axum::response::{IntoResponse, Response};
use futures_core::Stream;
use serde::de::DeserializeOwned;
use serde_json::{json, Map, Value};
use tokio::sync::oneshot;
use tokio::time::{sleep, timeout};

use crate::audit::{Audit, RunAudit, Whose};
use crate::channel::{ChannelError, ChannelSink, RunStream};
use crate::input::parse_input;
use crate::limits::{Gate, Lease, Limits, Refusal, RunBudget, Slot};
use crate::record::{Open, Place, Record, ThreadSink, SAVE_TIME};
use crate::replay;
use crate::run::{Run, RunError, RunIds, Sink};
use crate::store::{id_of, StoreError, Thread, ThreadStore};
use crate::trust::{
    dropped_value, Admitted, DefaultTrustPolicy, Dropped, DroppedKind, TrustPolicy, TrustedInput,
    INPUT_DROPPED,
};
use crate::types::{Event, Message};
use crate::Rejection;

/// Who is asking. The application implements it for what its own sign-in
/// extracts from a request, such as a session.
///
/// Threads, limits and tool results are kept by this key. So one fixed key is one person to
/// every limit, and a new owner for each visitor who sends no cookie is no limit at all: a proxy
/// has to count those. There is no default, and [`RunRequest`] does not compile without one. An application without
/// accounts gives each visitor an id of its own, as [`owner_key`](Self::owner_key) says, or one
/// fixed key if all of them may read each other's threads.
///
/// ```
/// use axum::extract::FromRequestParts;
/// use axum::http::{request::Parts, StatusCode};
/// use forma_ag_ui::Owner;
///
/// struct Session { user_id: u64 }
///
/// impl<S: Sync> FromRequestParts<S> for Session {
///     type Rejection = StatusCode;
///     async fn from_request_parts(parts: &mut Parts, _: &S) -> Result<Self, StatusCode> {
///         // Your own sign-in. Never a header the browser may set as it likes.
/// #       let _ = parts;
///         Err(StatusCode::UNAUTHORIZED)
///     }
/// }
///
/// impl Owner for Session {
///     fn owner_key(&self) -> String {
///         self.user_id.to_string()
///     }
/// }
/// ```
pub trait Owner {
    /// The key of this owner. An empty one is refused.
    ///
    /// **It is the id of an account, and never a secret**: no session token, and no value of a
    /// cookie that signs somebody in. The key itself is not sent to the page. But `forma-a2ui`
    /// makes the id of a thread from a digest of it, and that id is public: it is in the page, in
    /// each request and in your log, and whoever has it can check a guess of the key against it.
    ///
    /// Without accounts, where a cookie is all there is, give a digest of the cookie's value under
    /// a label of its own, such as the SHA-256 of `"my-app owner\0"` and the value, and make that
    /// value of 128 random bits or more: nobody finds it from the digest.
    fn owner_key(&self) -> String;
}

/// What a run route needs, kept in the router's state: the thread store and the
/// rules. It starts strict. Each `allow_` method lets more in.
///
/// Clones share the store and the counters.
///
/// An application whose state holds more, such as the database its sign-in
/// needs, says where the endpoint is in it. Without this the compiler only says
/// that the function is no `Handler`:
///
/// ```
/// use axum::extract::FromRef;
/// use forma_ag_ui::RunEndpoint;
/// # #[derive(Clone)] struct Database;
///
/// #[derive(Clone)]
/// struct App { agent: RunEndpoint, database: Database }
///
/// impl FromRef<App> for RunEndpoint {
///     fn from_ref(app: &App) -> Self {
///         app.agent.clone()
///     }
/// }
/// # use axum::{extract::{FromRequestParts, State}, http::{request::Parts, StatusCode}};
/// # use axum::{routing::post, Router};
/// # use forma_ag_ui::{MemoryThreadStore, Owner, Rejection, RunRequest, RunStream};
/// # struct Session;
/// # impl FromRequestParts<App> for Session {
/// #     type Rejection = StatusCode;
/// #     async fn from_request_parts(_: &mut Parts, app: &App) -> Result<Self, StatusCode> {
/// #         let _ = &app.database;
/// #         Ok(Self)
/// #     }
/// # }
/// # impl Owner for Session { fn owner_key(&self) -> String { "u-1".into() } }
/// # async fn agent(_: State<App>, request: RunRequest<Session>) -> Result<RunStream, Rejection> {
/// #     request.respond(|_, _| async {}).await
/// # }
/// # let agent_endpoint = RunEndpoint::new(MemoryThreadStore::new());
/// # let _: Router = Router::new()
/// #     .route("/agent", post(agent))
/// #     .with_state(App { agent: agent_endpoint, database: Database });
/// ```
#[derive(Clone)]
pub struct RunEndpoint {
    store: Arc<dyn ThreadStore>,
    policy: Arc<dyn TrustPolicy>,
    budget: Option<Arc<dyn RunBudget>>,
    audit: Option<Audit>,
    limits: Limits,
    gate: Arc<Gate>,
    origins: Vec<WebOrigin>,
    unmarked: bool,
    state_from_thread: bool,
}

impl fmt::Debug for RunEndpoint {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("RunEndpoint")
            .field("limits", &self.limits)
            .field("origins", &self.origins)
            .field("unmarked", &self.unmarked)
            .field("state_from_thread", &self.state_from_thread)
            .finish_non_exhaustive()
    }
}

impl RunEndpoint {
    /// An endpoint with the strict policy and the default limits.
    pub fn new(store: impl ThreadStore + 'static) -> Self {
        Self {
            store: Arc::new(store),
            policy: Arc::new(DefaultTrustPolicy::new()),
            budget: None,
            audit: None,
            limits: Limits::default(),
            gate: Arc::default(),
            origins: Vec::new(),
            unmarked: false,
            state_from_thread: false,
        }
    }

    /// Sets what of a request is taken.
    #[must_use]
    pub fn policy(mut self, policy: impl TrustPolicy + 'static) -> Self {
        self.policy = Arc::new(policy);
        self
    }

    /// Sets who is asked before each run.
    #[must_use]
    pub fn budget(mut self, budget: impl RunBudget + 'static) -> Self {
        self.budget = Some(Arc::new(budget));
        self
    }

    /// Puts on record who approved what, which tools ran, and what each run cost. Without
    /// this nothing is. No run waits for the log, and none fails with it.
    #[must_use]
    pub fn audit(mut self, audit: Audit) -> Self {
        self.audit = Some(audit);
        self
    }

    /// Sets the limits.
    #[must_use]
    pub fn limits(mut self, limits: Limits) -> Self {
        self.limits = limits;
        self
    }

    /// Lets pages of one more origin start runs, such as
    /// `https://admin.example.com`. Text that is not an origin, such as `*` or
    /// `null`, allows nothing.
    ///
    /// Behind a proxy that changes the `Host` header, name your own public
    /// origin here. The endpoint sends no CORS header, so a page of another
    /// origin also needs a CORS layer of yours.
    #[must_use]
    pub fn allow_origin(mut self, origin: &str) -> Self {
        self.origins.extend(WebOrigin::parse(origin));
        self
    }

    /// Lets requests in that carry neither `Origin` nor `Sec-Fetch-Site`. Every
    /// current browser sends one of them, so these come from other programs. Use
    /// it when callers sign in with a token and not with a cookie.
    #[must_use]
    pub fn allow_requests_without_origin(mut self) -> Self {
        self.unmarked = true;
        self
    }

    /// Makes the state the server's. Each run starts from the state that the thread
    /// has, and only a run changes it, with [`Run::save_state`]. **What a request
    /// carries as `state` is not read**: not checked, not compared, not kept. So a page
    /// that is older than its thread, such as a second tab, cannot save its state over a
    /// newer one, and there is no bound to set for what a page may send.
    ///
    /// **No page gets the state either**, not from a run and not with a replay. A run
    /// that sends a `STATE_SNAPSHOT` or a `STATE_DELTA` all the same is refused with
    /// [`ThreadSinkError::WhoseState`](crate::ThreadSinkError::WhoseState). What a page
    /// has to know, send it in an event of your own.
    ///
    /// Without the state, the page has another way to say that it has what the
    /// thread's last run left: it names that run in
    /// `forwardedProps.forma.follows`, as `{"version": 1, "runId": "..."}`. [`TrustedInput::page_shows`] is true only then, so a page that
    /// names no run, or an older one, is sent everything again and no changes.
    /// `conversation` of `@getforma/a2ui/conversation` names it.
    #[must_use]
    pub fn state_from_thread(mut self) -> Self {
        self.state_from_thread = true;
        self
    }

    /// Sets the store, in place of the one that it was made with: for one that stands
    /// around it ([`store`](Self::store)), such as one that says each failure in a log.
    #[must_use]
    pub fn with_store(mut self, store: impl ThreadStore + 'static) -> Self {
        self.store = Arc::new(store);
        self
    }

    /// The store of the threads, for a handler that has no run: the one that draws
    /// a page from a thread, or the one that deletes a conversation.
    #[must_use]
    pub fn store(&self) -> Arc<dyn ThreadStore> {
        Arc::clone(&self.store)
    }

    /// What is decided before anything of the body is read.
    fn check_head(&self, parts: &Parts) -> Result<(), Rejection> {
        if parts.method != Method::POST {
            return Err(Rejection::Method);
        }
        if !self.is_same_site(parts) {
            return Err(Rejection::CrossSite);
        }
        let content_type = one(&parts.headers, &header::CONTENT_TYPE).flatten();
        let essence = content_type.and_then(|text| text.split(';').next());
        if !essence.is_some_and(|text| text.trim().eq_ignore_ascii_case("application/json")) {
            return Err(Rejection::ContentType);
        }
        Ok(())
    }

    /// Whether the browser says that a page of this origin sent the request, or a
    /// page of an origin on the list. A page cannot write either header itself.
    fn is_same_site(&self, parts: &Parts) -> bool {
        const FETCH_SITE: HeaderName = HeaderName::from_static("sec-fetch-site");
        let (Some(origin), Some(site)) = (
            one(&parts.headers, &header::ORIGIN),
            one(&parts.headers, &FETCH_SITE),
        ) else {
            return false; // a header that is there twice, or is no text
        };
        let from = origin.and_then(WebOrigin::parse);
        if from
            .as_ref()
            .is_some_and(|from| self.origins.contains(from))
        {
            return true;
        }
        match (site, origin) {
            // The browser compared the origins itself, so no proxy is in the way.
            // `same-site` is another subdomain, which may be someone else's.
            (Some(site), _) => site == "same-origin",
            // Older browsers, and pages without TLS.
            (None, Some(_)) => from.is_some_and(|from| from.is_host_of(parts)),
            (None, None) => self.unmarked,
        }
    }
}

/// The one value of a header, or `Some(None)` without it. `None` if it is there
/// twice or is not text: two readers could see two values.
fn one<'a>(headers: &'a HeaderMap, name: &HeaderName) -> Option<Option<&'a str>> {
    let mut values = headers.get_all(name).iter();
    let first = values.next().map(|value| value.to_str().ok());
    match (first, values.next()) {
        (None, _) => Some(None),
        (Some(text), None) => text.map(Some),
        (Some(_), Some(_)) => None,
    }
}

/// `https://app.example`, with the port it stands for.
#[derive(Debug, Clone, PartialEq, Eq)]
struct WebOrigin {
    is_tls: bool,
    host: String,
    port: u16,
}

impl WebOrigin {
    fn parse(text: &str) -> Option<Self> {
        let (scheme, rest) = text.split_once("://")?;
        let is_tls = match scheme {
            "https" => true,
            "http" => false,
            _ => return None,
        };
        let authority: Authority = rest.parse().ok()?;
        Self::new(is_tls, &authority)
    }

    fn new(is_tls: bool, authority: &Authority) -> Option<Self> {
        let port = match (authority.port_u16(), authority.port()) {
            (Some(port), _) => port,
            (None, None) if is_tls => 443,
            (None, None) => 80,
            (None, Some(_)) => return None,
        };
        let is_plain = !authority.as_str().contains('@') && !authority.host().is_empty();
        is_plain.then(|| Self {
            is_tls,
            host: authority.host().to_ascii_lowercase(),
            port,
        })
    }

    /// Whether the request was sent to this origin.
    ///
    /// The server may stand behind a proxy that ends TLS, so it does not know the
    /// scheme, and an `http` page of the same host passes. It does not when the
    /// proxy says that the request came over TLS. The headers a proxy adds are
    /// used for this alone, because a client can write them too.
    fn is_host_of(&self, parts: &Parts) -> bool {
        let Some(authority) = parts.uri.authority().cloned().or_else(|| {
            let host = one(&parts.headers, &header::HOST)??;
            host.parse().ok()
        }) else {
            return false;
        };
        let forwarded = HeaderName::from_static("x-forwarded-proto");
        let came_over_tls = parts.uri.scheme_str() == Some("https")
            || parts.headers.get_all(forwarded).iter().any(|value| {
                let text = value.to_str().unwrap_or_default();
                text.split(',').any(|scheme| scheme.trim() == "https")
            });
        (self.is_tls || !came_over_tls) && Self::new(self.is_tls, &authority).as_ref() == Some(self)
    }
}

/// A run request that has passed every check. `O` says who is asking.
///
/// Take it as the last argument of a handler and answer with
/// [`respond`](Self::respond):
///
/// ```
/// use axum::{routing::post, Router};
/// use forma_ag_ui::{MemoryThreadStore, RunEndpoint, RunRequest, RunStream, Rejection};
/// # use axum::{extract::FromRequestParts, http::{request::Parts, StatusCode}};
/// # struct Session;
/// # impl<S: Sync> FromRequestParts<S> for Session {
/// #     type Rejection = StatusCode;
/// #     async fn from_request_parts(_: &mut Parts, _: &S) -> Result<Self, StatusCode> { Ok(Self) }
/// # }
/// # impl forma_ag_ui::Owner for Session { fn owner_key(&self) -> String { "u-1".into() } }
///
/// async fn agent(request: RunRequest<Session>) -> Result<RunStream, Rejection> {
///     request
///         .respond(|input, mut run| async move {
///             let answer = format!("answer-to-{}", input.run_id());
///             if run.text(answer, "Two changes went out today.").await.is_ok() {
///                 let _ = run.complete().await;
///             }
///         })
///         .await
/// }
///
/// let app: Router = Router::new()
///     .route("/agent", post(agent))
///     .with_state(RunEndpoint::new(MemoryThreadStore::new()));
/// ```
///
/// Without an owner it does not compile:
///
/// ```compile_fail,E0107
/// # use forma_ag_ui::RunRequest;
/// async fn agent(request: RunRequest) {}
/// ```
///
/// # What is checked, in this order
///
/// 1. The method, the site it came from and the content type.
/// 2. The owner, by the application's own extractor.
/// 3. How often this owner asks.
/// 4. The size of the body, the time it takes, its depth and its shape.
/// 5. That the thread has no open run, and the owner not too many.
/// 6. The thread from the store, and the [`TrustPolicy`].
/// 7. The answers to what the thread's last run stopped to ask.
///
/// A request that fails one gets a [`Rejection`], and nothing of it is kept.
///
/// The [`RunBudget`] is asked after all of these and after whatever your handler refuses
/// itself: by [`respond`](Self::respond), at the moment when the run is about to be opened.
/// So a request that is refused before that takes nothing from the ledger, and what your
/// handler does before `respond` runs also for an owner whose ledger is empty. A run that does
/// nothing for the person is opened without it: [`without_budget`](Self::without_budget).
///
/// # A page that does not know what was asked
///
/// The end of a run can get lost, and a second tab never had it. So a request
/// that says nothing about the open interrupts is not refused: its run asks them
/// again, and your code does not run. Nothing of the request is kept but the run
/// id. The page sends its messages again with the answers.
///
/// # A page that does not have the conversation
///
/// The messages of a request say what the page holds. If something is missing among
/// them that was said after the oldest one, or is cut short there, the page lost a
/// response or is another tab. Its run then begins with the thread as
/// snapshots: the state, the messages and the activities. The run starts from that
/// state, and not from the one in the request, which is older.
///
/// A page that was just opened asks for the snapshots alone, with
/// `"forwardedProps": {"forma": {"replay": {"version": 1}}}`. Your code does not
/// run, no budget is asked and nothing is saved. The answer ends as the last run
/// did: with its questions, as cancelled if it was stopped, or as a success. A
/// thread that is not there gives an empty conversation.
///
/// # How long a response counts
///
/// As an open run of its owner until its last event is handed to the connection, whatever it
/// answers and however long ago its run ended: until then its events wait in the memory of the
/// server. So a page that does not read holds one of
/// [`runs_per_owner`](Limits::runs_per_owner), and no more than those.
#[derive(Debug)]
pub struct RunRequest<O> {
    /// Who is asking, as the application's extractor made it.
    pub owner: O,
    input: TrustedInput,
    ids: RunIds,
    dropped: Option<Value>,
    /// What the page does not have yet.
    head: Vec<Event>,
    thread: Thread,
    revision: Option<u64>,
    /// Answers to questions that are not open. They are for the audit log.
    ignored: Vec<String>,
    /// What the page says of the consent to its tools. For the audit log too.
    consents: Map<String, Value>,
    store: Arc<dyn ThreadStore>,
    /// `None` for a page that asks for the thread alone: no run is open, and nothing is saved.
    lease: Option<Lease>,
    /// The response counts as an open run of its owner until its last event is handed to the
    /// connection, also when the run has ended long before.
    slot: Arc<Slot>,
    /// Who is asked when the run is about to be opened. `None` without a ledger, and for a
    /// response that opens no run of the application's.
    budget: Option<Arc<dyn RunBudget>>,
    key: String,
}

impl fmt::Debug for dyn ThreadStore {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str("ThreadStore")
    }
}

impl<S, O> FromRequest<S> for RunRequest<O>
where
    S: Send + Sync,
    RunEndpoint: FromRef<S>,
    O: Owner + FromRequestParts<S> + Send,
{
    /// A [`Rejection`], or the one of the owner's extractor.
    type Rejection = Response;

    async fn from_request(request: Request, state: &S) -> Result<Self, Response> {
        Self::read(RunEndpoint::from_ref(state), request, state).await
    }
}

impl<O: Owner + Send> RunRequest<O> {
    /// Checks a request as the extractor does, for a handler that holds its endpoint
    /// itself and not in the router's state.
    ///
    /// # Errors
    ///
    /// A [`Rejection`], or the one of the owner's extractor, as a response.
    #[allow(clippy::result_large_err)] // as the extractor gives it: once for a request that is refused
    pub async fn read<S>(
        endpoint: RunEndpoint,
        request: Request,
        state: &S,
    ) -> Result<Self, Response>
    where
        S: Send + Sync,
        O: FromRequestParts<S>,
    {
        let (mut parts, body) = request.into_parts();
        endpoint
            .check_head(&parts)
            .map_err(IntoResponse::into_response)?;
        let owner = O::from_request_parts(&mut parts, state)
            .await
            .map_err(IntoResponse::into_response)?;
        Self::check(endpoint, owner, &parts.headers, body)
            .await
            .map_err(IntoResponse::into_response)
    }
}

impl<O: Owner> RunRequest<O> {
    async fn check(
        endpoint: RunEndpoint,
        owner: O,
        headers: &HeaderMap,
        body: Body,
    ) -> Result<Self, Refusal> {
        let limits = &endpoint.limits;
        let key = owner.owner_key();
        if key.is_empty() {
            return Err(Rejection::NoOwner.into());
        }
        endpoint.gate.request(&key, limits)?;
        let body = read(body, headers, limits).await?;
        let mut request = parse_input(&body, limits)?;
        drop(body);

        let lease = endpoint.gate.run(&key, &request.thread_id, limits)?;
        let stored = endpoint
            .store
            .load(&key, &request.thread_id)
            .await
            .map_err(refusal)?;
        let (mut thread, revision) = match stored {
            Some(stored) => (stored.thread, Some(stored.revision)),
            None => (Thread::default(), None),
        };
        let ids = RunIds {
            thread_id: request.thread_id.clone(),
            run_id: request.run_id.clone(),
            parent_run_id: request.parent_run_id.clone(),
        };
        let resume = request.resume.take().unwrap_or_default();
        let is_replay = replay::is_asked(&mut request);
        let consents = replay::consents(&mut request);
        let whose = || Whose {
            owner: key.clone(),
            thread_id: ids.thread_id.clone(),
            run_id: ids.run_id.clone(),
        };
        let has_tools = request
            .tools
            .as_ref()
            .is_some_and(|tools| !tools.is_empty())
            || request.messages.iter().any(|message| match message {
                Message::Tool(_) => true,
                Message::Assistant(message) => message.tool_calls.is_some(),
                _ => false,
            });
        // The state is the server's then, and nothing of the page's is read.
        if endpoint.state_from_thread {
            request.state = None;
        }
        // The page says that it has what the thread's last run left.
        let follows = replay::follows(&mut request);
        let follows_last = thread.last_run().is_some() && thread.last_run() == follows.as_deref();
        let ids_on_the_page = request.messages.iter().filter_map(id_of);
        let named: BTreeSet<String> = ids_on_the_page.map(str::to_owned).collect();
        let is_behind = is_replay || thread.says_more_than(&request.messages, has_tools);
        let own = if is_behind {
            replay::only_on_the_page(&request.messages, &thread)
        } else {
            Vec::new()
        };
        if is_replay {
            if thread.has_run(&ids.run_id) {
                return Err(Rejection::RunIdUsed.into());
            }
            // The policy still says what the application hears of the page.
            request.messages.clear();
            request.state = None;
        }
        let mut asked = match request.messages.last() {
            Some(Message::User(message)) => Some(message.id.clone()),
            _ => None,
        };
        let mut admitted = endpoint.policy.admit(request, &thread)?;
        let is_servers = is_behind || endpoint.state_from_thread;
        if let Some(state) = thread.state().filter(|_| is_servers) {
            admitted.state = state.clone();
        }
        let last_state = thread.state().cloned();
        let state_is_servers = endpoint.state_from_thread;
        let is_stale = state_is_servers && !follows_last;
        let page_is_current = !is_behind && !thread.is_cut() && !is_stale;
        let input = |thread: &Thread, admitted: Admitted| TrustedInput {
            thread_id: ids.thread_id.clone(),
            run_id: ids.run_id.clone(),
            history: thread.entries().to_vec(),
            asked: None,
            brought: Vec::new(),
            page_tools: admitted.page_tools,
            state: admitted.state,
            context: admitted.context,
            forwarded_props: admitted.forwarded_props,
            answers: Vec::new(),
            repeated_answers: Vec::new(),
            activities: thread.activities().cloned().collect(),
            kept: thread.all_kept().clone(),
            unfinished: thread.unfinished().to_vec(),
            on_page: BTreeSet::new(),
            last_state,
            page_is_current,
            state_is_servers,
            audit: None,
        };
        if is_replay {
            let head = replay::snapshots(&thread, own, &[], &named, state_is_servers);
            return Ok(Self {
                owner,
                input: TrustedInput {
                    on_page: replay::on_page(named, &head),
                    ..input(&thread, admitted)
                },
                ids,
                dropped: None,
                head,
                thread,
                revision,
                ignored: Vec::new(),
                consents,
                store: endpoint.store,
                lease: None,
                slot: lease.slot(),
                budget: None,
                key,
            });
        }
        let taken = thread
            .answer(&resume, SystemTime::now())
            .inspect_err(|error| {
                if let Some(audit) = &endpoint.audit {
                    audit.refused_answer(&whose(), error, &thread, resume.len());
                }
            })?;
        let ignored = taken.ignored.iter();
        admitted
            .dropped
            .extend(ignored.map(|id| Dropped::new(DroppedKind::ResumeEntry, id)));
        let asks_again = !thread.interrupts().is_empty();
        if asks_again {
            asked = None;
            admitted.messages.clear();
        }
        let ids_of = admitted.messages.iter().filter_map(id_of);
        let brought: Vec<String> = ids_of.map(str::to_owned).collect();
        let messages = std::mem::take(&mut admitted.messages);
        thread.begin(&ids.run_id, messages)?;
        if asks_again && !follows_last {
            thread.asked_again();
        }
        let own = if asks_again { own } else { Vec::new() };
        let head = if is_behind {
            replay::snapshots(&thread, own, &brought, &named, state_is_servers)
        } else {
            Vec::new()
        };
        let dropped = dropped_value(&admitted.dropped);
        Ok(Self {
            owner,
            input: TrustedInput {
                asked,
                brought,
                answers: taken.answers,
                repeated_answers: taken.repeated,
                on_page: replay::on_page(named, &head),
                audit: endpoint
                    .audit
                    .map(|audit| RunAudit::new(audit, whose(), taken.late)),
                ..input(&thread, admitted)
            },
            ids,
            dropped,
            head,
            thread,
            revision,
            ignored: taken.ignored,
            consents,
            store: endpoint.store,
            slot: lease.slot(),
            lease: Some(lease),
            // To ask again costs nothing, and the page could not go on without it.
            budget: endpoint.budget.filter(|_| !asks_again),
            key,
        })
    }
}

/// A run request for a thread that is this owner's by the application's word. Only
/// [`RunRequest::owning`] makes one.
///
/// What reads the thread as the application's own data takes this, and no
/// [`RunRequest`]: the typed state ([`state`](Self::state)) here, and the surfaces
/// of `forma-a2ui`. So a handler that leaves the decision out does not compile:
///
/// ```compile_fail,E0599
/// # use forma_ag_ui::{Rejection, RunRequest};
/// # struct Session;
/// # #[derive(Default, serde::Deserialize)] struct Notes;
/// fn notes(request: RunRequest<Session>) -> Result<Notes, Rejection> {
///     request.state() // nobody said whose thread it is
/// }
/// ```
#[derive(Debug)]
pub struct ThreadRequest<O>(RunRequest<O>);

impl<O> RunRequest<O> {
    /// Says whose thread it is. `owns` gets the owner and the id of the thread that
    /// the request names, and says whether that thread is this owner's.
    ///
    /// **A thread id is the page's word.** The store keeps threads by owner, so
    /// nobody reads the thread of another. But a page stays open when somebody else
    /// signs in on the same browser, and what is pressed there then would be done to
    /// the thread of the new person. Only the id tells: give each person ids of
    /// their own, never a constant, and say here which ones those are.
    ///
    /// ```
    /// # use forma_ag_ui::{Rejection, RunRequest, ThreadRequest};
    /// # struct Session { conversations: Vec<String> }
    /// fn theirs(request: RunRequest<Session>) -> Result<ThreadRequest<Session>, Rejection> {
    ///     request.owning(|session, thread_id| session.conversations.iter().any(|id| id == thread_id))
    /// }
    /// ```
    ///
    /// # Errors
    ///
    /// [`Rejection::ThreadNotYours`], an HTTP 403 with the code `THREAD_NOT_YOURS`.
    /// Nothing has been kept by then.
    pub fn owning(
        self,
        owns: impl FnOnce(&O, &str) -> bool,
    ) -> Result<ThreadRequest<O>, Rejection> {
        if owns(&self.owner, self.input.thread_id()) {
            Ok(ThreadRequest(self))
        } else {
            Err(Rejection::ThreadNotYours)
        }
    }
}

impl<O> ThreadRequest<O> {
    /// Who is asking.
    pub fn owner(&self) -> &O {
        &self.0.owner
    }

    /// What the server takes from the request: see [`RunRequest::input`].
    pub fn input(&self) -> &TrustedInput {
        &self.0.input
    }

    /// Whether the store has no thread of this id for this owner: the request would make it. A server that names
    /// its threads itself, before a page can ask for one, refuses such a request.
    pub fn is_new(&self) -> bool {
        self.0.revision.is_none()
    }

    /// The same request, whose run is opened without the ledger: see [`RunRequest::without_budget`].
    #[must_use]
    pub fn without_budget(self) -> Self {
        Self(self.0.without_budget())
    }

    /// The state that the run starts from, as a type of the application's: see
    /// [`TrustedInput::state_as`].
    ///
    /// # Errors
    ///
    /// [`Rejection::StateUnreadable`] when this version cannot read it.
    pub fn state<S: DeserializeOwned + Default>(&self) -> Result<S, Rejection> {
        Ok(self.0.input.state_as()?)
    }

    /// Starts the run and gives its response: see [`RunRequest::respond`].
    ///
    /// # Errors
    ///
    /// As [`RunRequest::respond`]: a ledger that says no, or a thread that cannot be saved. No
    /// run has started then.
    pub async fn respond<W, F>(self, work: W) -> Result<RunStream, Rejection>
    where
        W: FnOnce(TrustedInput, Run<ThreadSink>) -> F + Send + 'static,
        F: Future<Output = ()> + Send + 'static,
    {
        self.0.respond(work).await
    }

    /// As [`respond`](Self::respond), for work that needs to know who asked: it is given the owner too.
    ///
    /// # Errors
    ///
    /// As [`respond`](Self::respond). No run has started then.
    pub async fn respond_as<W, F>(self, work: W) -> Result<RunStream, Rejection>
    where
        O: Send + 'static,
        W: FnOnce(O, TrustedInput, Run<ThreadSink>) -> F + Send + 'static,
        F: Future<Output = ()> + Send + 'static,
    {
        let RunRequest {
            owner,
            input,
            ids,
            dropped,
            head,
            thread,
            revision,
            ignored,
            consents,
            store,
            lease,
            slot,
            budget,
            key,
        } = self.0;
        let request = RunRequest {
            owner: (),
            input,
            ids,
            dropped,
            head,
            thread,
            revision,
            ignored,
            consents,
            store,
            lease,
            slot,
            budget,
            key,
        };
        let respond = request.respond(move |input, run| work(owner, input, run));
        respond.await
    }
}

impl<O> RunRequest<O> {
    /// What the server takes from the request. A handler can look at it and
    /// still answer with an HTTP error. Nothing has been kept by then.
    pub fn input(&self) -> &TrustedInput {
        &self.input
    }

    /// The same request, whose run is opened without asking the [`RunBudget`]: it takes nothing,
    /// and an owner whose ledger is empty has it too.
    ///
    /// **For a run that asks no model and does nothing for the person**, such as one that only
    /// sends a page the screen that the thread has. Decide that from what the server makes of
    /// the request, and not from what the page calls it: a page can say that it wants the
    /// screen alone and bring words, an answer, a press or the result of a tool with it. So
    /// look at [`input`](Self::input) first: at `is_question_new`, `results`, `answers` and
    /// `repeated_answers`.
    ///
    /// Everything else holds as for any run: how often the owner may ask, one open run for the
    /// thread, and the save. The response counts as an open run of its owner until its last
    /// event is handed to the connection, as every response does.
    #[must_use]
    pub fn without_budget(mut self) -> Self {
        self.budget = None;
        self
    }

    /// Saves what the page brought to the thread, starts the run and gives its
    /// response. `work` writes the run, as with [`RunStream::spawn`].
    ///
    /// The run has sent `RUN_STARTED` when `work` gets it, and the custom event
    /// [`INPUT_DROPPED`] if anything was dropped. Its messages are saved in the
    /// thread by the [`ThreadSink`], and so is what it stops to ask. If the page
    /// has to be asked again first, or asks for the conversation alone, `work` is
    /// not called.
    ///
    /// When this is dropped while it waits for the store, as when the connection breaks,
    /// the save goes on for 10 seconds more. What it saved is on record, the run ends as
    /// cancelled, and `work` is not called.
    ///
    /// The application's [`RunBudget`] is asked here, and nowhere before: when `work` is about
    /// to be called and nothing is saved yet, and not after
    /// [`without_budget`](Self::without_budget). A request that was refused until now has taken
    /// nothing from the ledger. What your handler did before this call it did without the
    /// ledger's yes, so what costs something belongs into `work`.
    ///
    /// # Errors
    ///
    /// [`Rejection::BudgetSpent`] when the ledger says no, and when the thread cannot be saved.
    /// No run has started then.
    pub async fn respond<W, F>(mut self, work: W) -> Result<RunStream, Rejection>
    where
        W: FnOnce(TrustedInput, Run<ThreadSink>) -> F + Send + 'static,
        F: Future<Output = ()> + Send + 'static,
    {
        let ledger = self.budget.take();
        let asked = ledger.map(|it| (it, self.key.clone(), self.ids.thread_id.clone()));
        // A dropped request must not part what the store has from the log, nor from the end
        // of the run. So all of it is in a task of its own.
        let (waits, page) = oneshot::channel();
        let begin = self.begin(work, page);
        // Not in that task: a ledger that hangs is dropped with the request, and the thread is free again.
        if let Some((ledger, owner, thread_id)) = asked {
            if !ledger.allow(&owner, &thread_id).await {
                return Err(Rejection::BudgetSpent);
            }
        }
        let begun = tokio::spawn(begin).await;
        drop(waits);
        // It ends without a result when the runtime stops, or a part of it panics.
        begun.unwrap_or(Err(Rejection::StoreFailed))
    }

    /// `page` ends when nobody waits for the response any more.
    fn begin<W, F>(
        self,
        work: W,
        page: oneshot::Receiver<()>,
    ) -> impl Future<Output = Result<RunStream, Rejection>> + Send + 'static
    where
        W: FnOnce(TrustedInput, Run<ThreadSink>) -> F + Send + 'static,
        F: Future<Output = ()> + Send + 'static,
    {
        let Self {
            mut input,
            ids,
            dropped,
            head,
            mut thread,
            revision,
            ignored,
            consents,
            store,
            lease,
            slot,
            key: owner,
            ..
        } = self;
        async move {
            let Some(lease) = lease else {
                return Ok(RunStream::spawn(move |page| async move {
                    // On an error the page is gone.
                    let _ = restate(page, ids, head, &thread).await;
                })
                .holding(slot));
            };
            let asks_again = thread.interrupts().to_vec();
            // Until the run has ended, what the store has is a run that was cut. If this process
            // dies now, nobody else would say so, and the page would take the thread for whole.
            let was_cut = thread.set_cut(asks_again.is_empty() || thread.is_cut());
            let save = async {
                let save = store.save(&owner, &ids.thread_id, revision, &thread);
                save.await
            };
            let saved = while_somebody_waits(save, page).await;
            // One that hangs or panics has failed.
            let revision = saved
                .map_or(Err(Rejection::StoreFailed), |it| it.map_err(refusal))
                .inspect_err(|error| {
                    if let (Some(audit), Rejection::StoreFailed) = (&input.audit, error) {
                        audit.unsaved(&input, &thread, &consents, error.code());
                    }
                })?;
            thread.set_cut(was_cut);
            if let Some(audit) = &input.audit {
                audit.ignored_answers(&ignored, |id| thread.has_asked(id));
            }
            // To ask again is no run of the agent's, and nothing new was asked.
            input.audit = input.audit.filter(|_| asks_again.is_empty());
            if let Some(audit) = &input.audit {
                audit.began(&input, ids.parent_run_id.as_deref(), &thread, &consents);
            }
            // The server's state is the thread's already, and only `Run::save_state` changes it.
            if asks_again.is_empty() && !input.state_is_servers {
                thread.set_state(input.state.clone());
            }
            let page_tools: Vec<String> = input
                .page_tools
                .iter()
                .map(|tool| tool.name.clone())
                .collect();
            let open = Open {
                record: Record::new(thread, &page_tools),
                place: Place {
                    store,
                    owner,
                    thread_id: ids.thread_id.clone(),
                    revision,
                },
                lease,
                audit: input.audit.clone(),
                state_is_servers: input.state_is_servers,
                is_unsaved: false,
                noted: None,
            };
            Ok(RunStream::spawn(move |page| {
                // Now, and not when the work is first polled: if the page has left by then it
                // never is, and the run still has to end.
                let state = (!input.state_is_servers).then(|| input.state.clone());
                let run = Run::open(ThreadSink::new(page, open), ids, &page_tools, state);
                async move {
                    // On an error the run is dropped, which ends the stream.
                    let Ok(mut run) = run else { return };
                    if run.flush().await.is_err() || send_all(&mut run, head).await.is_err() {
                        return;
                    }
                    if let Some(sink) = run.sink_mut() {
                        sink.is_restating = false;
                    }
                    if let Some(names) = dropped {
                        if run.custom(INPUT_DROPPED, names).await.is_err() {
                            return;
                        }
                    }
                    if !asks_again.is_empty() {
                        // On an error the run is dropped, which ends the stream.
                        let _ = run.ask_again(asks_again).await;
                        return;
                    }
                    work(input, run).await;
                }
            })
            .holding(slot))
        }
    }
}

/// Does the work while `page` is open and [`SAVE_TIME`] longer. `None` if it takes more:
/// a store that hangs must not keep the thread closed when nobody waits any more. `None`
/// too if it panics, because the store may have saved by then, and that goes on record.
async fn while_somebody_waits<T>(
    work: impl Future<Output = T>,
    page: oneshot::Receiver<()>,
) -> Option<T> {
    let mut work = pin!(work);
    let mut late = pin!(async {
        let _ = page.await;
        sleep(SAVE_TIME).await;
    });
    poll_fn(|cx| {
        // After a panic the work is not polled again.
        let polled = catch_unwind(AssertUnwindSafe(|| work.as_mut().poll(cx)));
        match polled {
            Ok(Poll::Ready(done)) => Poll::Ready(Some(done)),
            Ok(Poll::Pending) => late.as_mut().poll(cx).map(|()| None),
            Err(_) => Poll::Ready(None),
        }
    })
    .await
}

/// Gives a page the thread as it is, in a run that ends as the thread's last one did.
async fn restate(
    page: ChannelSink,
    ids: RunIds,
    head: Vec<Event>,
    thread: &Thread,
) -> Result<(), RunError<ChannelError>> {
    let mut run = Run::start(page, ids, &[], None).await?;
    send_all(&mut run, head).await?;
    if !thread.interrupts().is_empty() {
        run.interrupt(thread.interrupts().to_vec()).await?;
    } else if thread.is_cut() {
        run.cancel().await?;
    } else {
        run.complete().await?;
    }
    Ok(())
}

/// Sends what the page does not have. One that the guard refuses is left out: the
/// conversation goes on, and the page is told the rest.
async fn send_all<S: Sink>(run: &mut Run<S>, events: Vec<Event>) -> Result<(), RunError<S::Error>> {
    for event in events {
        if let Err(error @ RunError::Sink(_)) = run.emit(event).await {
            return Err(error);
        }
    }
    Ok(())
}

fn refusal(error: StoreError) -> Rejection {
    match error {
        StoreError::Conflict => Rejection::ThreadChanged,
        StoreError::Failed(_) => Rejection::StoreFailed,
    }
}

/// Reads the body within its size and its time.
async fn read(body: Body, headers: &HeaderMap, limits: &Limits) -> Result<Vec<u8>, Rejection> {
    let declared = headers
        .get(header::CONTENT_LENGTH)
        .and_then(|length| length.to_str().ok()?.parse::<u64>().ok());
    if declared.is_some_and(|length| length > limits.body_bytes as u64) {
        return Err(Rejection::BodyTooLarge);
    }
    let whole = async {
        let mut chunks = pin!(body.into_data_stream());
        let mut bytes = Vec::new();
        while let Some(chunk) = poll_fn(|cx| chunks.as_mut().poll_next(cx)).await {
            let chunk = chunk.map_err(|_| Rejection::BodyUnreadable)?;
            if chunk.len() > limits.body_bytes - bytes.len() {
                return Err(Rejection::BodyTooLarge);
            }
            bytes.extend_from_slice(&chunk);
        }
        Ok(bytes)
    };
    timeout(limits.body_time, whole)
        .await
        .unwrap_or(Err(Rejection::BodyTooSlow))
}

impl IntoResponse for Refusal {
    fn into_response(self) -> Response {
        let after = self
            .wait
            .map(|wait| [(header::RETRY_AFTER, wait.to_string())]);
        (after, self.rejection).into_response()
    }
}

impl IntoResponse for Rejection {
    fn into_response(self) -> Response {
        let status = StatusCode::from_u16(self.status()).unwrap_or(StatusCode::BAD_REQUEST);
        let body = json!({"error": self.message(), "code": self.code()}).to_string();
        let headers = [
            ("content-type", "application/json"),
            ("cache-control", "no-store"),
            ("x-content-type-options", "nosniff"),
        ];
        (status, headers, body).into_response()
    }
}
