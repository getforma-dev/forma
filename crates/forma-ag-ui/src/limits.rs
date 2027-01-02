//! What one owner may ask of the server, and who decides about spending.

use std::fmt;
use std::future::Future;
use std::pin::Pin;
use std::time::Duration;

/// A future behind a pointer, so that the traits of this crate work as `Arc<dyn …>`.
pub type BoxFuture<'a, T> = Pin<Box<dyn Future<Output = T> + Send + 'a>>;

/// The limits of a run endpoint. Going over one is an HTTP error, never a stream.
///
/// Nesting is no field: a request is read to [`MAX_DEPTH`](crate::check::MAX_DEPTH)
/// levels, the depth a page reads too. Neither is one open run for each thread.
///
/// ```
/// use forma_ag_ui::Limits;
///
/// let limits = Limits { runs_per_owner: 2, ..Limits::default() };
/// assert_eq!(limits.body_bytes, 2_097_152);
/// ```
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Limits {
    /// The size of a request body.
    pub body_bytes: usize,
    /// The time a client has to send the whole body.
    pub body_time: Duration,
    /// How many messages of a request are looked at, counted from the last. A
    /// longer list is served: the history comes from the server's store.
    pub messages: usize,
    /// The requests of one owner in any 60 seconds. `usize::MAX` turns it off.
    pub requests_per_minute: usize,
    /// The runs one owner may have open. Every response counts as one until its last event is
    /// handed to the connection, also when its run has ended: what a page has not read waits in
    /// the memory of the server. So this bounds that memory too. A page that reads is done with
    /// a response as soon as it has all of it.
    pub runs_per_owner: usize,
}

impl Default for Limits {
    fn default() -> Self {
        Self {
            body_bytes: 2_097_152,
            body_time: Duration::from_secs(30),
            messages: 200,
            requests_per_minute: 60,
            runs_per_owner: 4,
        }
    }
}

/// Asked at the one moment when a run is about to be opened: after every refusal of the
/// endpoint, of your handler and of what stands on the endpoint, and before anything is saved.
///
/// This is where an application looks at its own ledger. The crate knows no
/// prices, and its own limits count in the memory of one process.
///
/// # What takes one from the ledger
///
/// Every way in which a request can end. With a `Conversation` of `forma-a2ui` a page that is
/// loaded takes nothing:
///
/// | The request | The ledger |
/// |---|---|
/// | Is refused while it is read: the site it came from, the owner, how often they ask, the body, a thread with an open run, too many open runs, the store, the [`TrustPolicy`](crate::TrustPolicy), a run id that was used, an answer that is not taken | Not asked |
/// | Is refused after that and before `RunRequest::respond`: by `RunRequest::owning`, by a typed state that cannot be read, by an error of your handler, or by what stands on the endpoint, as a `Conversation` of `forma-a2ui` refuses a thread of somebody else, a thread that no server made, a page without a catalog in common and a page of another release | Not asked |
/// | Asks for its thread alone | Not asked |
/// | Opens its run with `RunRequest::without_budget`, as a `Conversation` of `forma-a2ui` does for a page that asks for its screen alone | Not asked, also when its thread cannot be saved |
/// | Names none of the questions that are open, so they are asked once more | Not asked |
/// | Hears no from the ledger: `BUDGET_SPENT` | Asked. Whether a no takes something is the ledger's own |
/// | Opens its run, however that run ends | Takes one |
/// | Was allowed, and its thread could not be saved in that moment: `STORE_FAILED` or `THREAD_CHANGED` | Has taken one. Nothing gives it back |
/// | Is left by its page before its run has begun: while the ledger is asked, or after the yes while the thread is saved | May have taken one. The work is not called, and nothing gives it back |
///
/// What your handler does before `RunRequest::respond` is done before the ledger is asked, also
/// for an owner who has nothing left. So put what costs something, such as a call to a paid
/// service, into the work that you give to `respond`.
///
/// Two requests at the same moment with one run left are both asked, each on its own. That
/// only one of them hears yes is the ledger's to hold: take one and answer in one step, as
/// for any two clients of it.
///
/// ```
/// use forma_ag_ui::{BoxFuture, RunBudget};
///
/// struct Ledger;
///
/// impl RunBudget for Ledger {
///     fn allow<'a>(&'a self, owner: &'a str, _thread_id: &'a str) -> BoxFuture<'a, bool> {
///         Box::pin(async move { credit_of(owner).await > 0 })
///     }
/// }
/// # async fn credit_of(_owner: &str) -> u32 { 1 }
/// ```
pub trait RunBudget: Send + Sync {
    /// Whether this owner may start a run on this thread now.
    fn allow<'a>(&'a self, owner: &'a str, thread_id: &'a str) -> BoxFuture<'a, bool>;
}

impl fmt::Debug for dyn RunBudget {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str("RunBudget")
    }
}

#[cfg(feature = "axum")]
pub(crate) use gate::{Gate, Lease, Refusal, Slot};

#[cfg(feature = "axum")]
mod gate {
    use std::collections::{BTreeSet, HashMap, VecDeque};
    use std::sync::{Arc, Mutex, MutexGuard, PoisonError};
    use std::time::Duration;

    use tokio::time::Instant;

    use super::Limits;
    use crate::Rejection;

    const MINUTE: Duration = Duration::from_secs(60);

    /// Why a request starts no run, and when to ask again, where that is known.
    #[derive(Debug, Clone, Copy)]
    pub(crate) struct Refusal {
        pub(crate) rejection: Rejection,
        /// Whole seconds, for `Retry-After`.
        pub(crate) wait: Option<u64>,
    }

    impl<E: Into<Rejection>> From<E> for Refusal {
        fn from(why: E) -> Self {
            Self {
                rejection: why.into(),
                wait: None,
            }
        }
    }

    /// Counts requests and open runs, by owner, in this process.
    #[derive(Debug, Default)]
    pub(crate) struct Gate(Mutex<Counts>);

    #[derive(Debug, Default)]
    struct Counts {
        requests: HashMap<String, VecDeque<Instant>>,
        /// When owners without a recent request were last forgotten.
        swept: Option<Instant>,
        open: HashMap<String, Open>,
    }

    /// What one owner has open.
    #[derive(Debug, Default)]
    struct Open {
        slots: usize,
        /// The threads with an open run.
        threads: BTreeSet<String>,
    }

    impl Gate {
        /// Counts a request. One that is refused does not count.
        pub(crate) fn request(&self, owner: &str, limits: &Limits) -> Result<(), Refusal> {
            if limits.requests_per_minute == usize::MAX {
                return Ok(());
            }
            let now = Instant::now();
            let recent = |at: &Instant| now.duration_since(*at) < MINUTE;
            let mut counts = self.lock();
            if !counts.swept.as_ref().is_some_and(recent) {
                counts
                    .requests
                    .retain(|_, times| times.back().is_some_and(recent));
                counts.swept = Some(now);
            }
            let times = counts.requests.entry(owner.to_owned()).or_default();
            while times.front().is_some_and(|at| !recent(at)) {
                times.pop_front();
            }
            if times.len() >= limits.requests_per_minute {
                // When the oldest that is in the way is a minute old. A limit of 0 has none.
                let first = times.get(times.len() - limits.requests_per_minute);
                let left = first.map(|at| MINUTE.saturating_sub(now.duration_since(*at)));
                return Err(Refusal {
                    rejection: Rejection::TooManyRequests,
                    wait: left.map(|left| left.as_secs() + u64::from(left.subsec_nanos() > 0)),
                });
            }
            times.push_back(now);
            Ok(())
        }

        /// Opens a run. The thread is closed to others until the lease is dropped.
        pub(crate) fn run(
            self: &Arc<Self>,
            owner: &str,
            thread_id: &str,
            limits: &Limits,
        ) -> Result<Lease, Refusal> {
            let mut counts = self.lock();
            let known = counts.open.get(owner);
            if known.is_some_and(|open| open.threads.contains(thread_id)) {
                return Err(Rejection::ThreadBusy.into());
            }
            if known.map_or(0, |open| open.slots) >= limits.runs_per_owner {
                // A run can end at any moment, and nobody knows when. So the shortest wait there is.
                return Err(Refusal {
                    rejection: Rejection::TooManyRuns,
                    wait: Some(1),
                });
            }
            let open = counts.open.entry(owner.to_owned()).or_default();
            open.slots += 1;
            open.threads.insert(thread_id.to_owned());
            let slot = Arc::new(Slot {
                gate: Arc::clone(self),
                owner: owner.to_owned(),
            });
            Ok(Lease {
                slot,
                thread_id: thread_id.to_owned(),
            })
        }

        fn lock(&self) -> MutexGuard<'_, Counts> {
            self.0.lock().unwrap_or_else(PoisonError::into_inner)
        }
    }

    /// One of the runs that an owner may have open.
    #[derive(Debug)]
    pub(crate) struct Slot {
        gate: Arc<Gate>,
        owner: String,
    }

    impl Drop for Slot {
        fn drop(&mut self) {
            let mut counts = self.gate.lock();
            if let Some(open) = counts.open.get_mut(&self.owner) {
                open.slots -= 1;
                if open.slots == 0 {
                    counts.open.remove(&self.owner);
                }
            }
        }
    }

    /// The one open run of a thread.
    #[derive(Debug)]
    pub(crate) struct Lease {
        slot: Arc<Slot>,
        thread_id: String,
    }

    impl Lease {
        /// Its slot, to hold when the thread is open to others again.
        pub(crate) fn slot(&self) -> Arc<Slot> {
            Arc::clone(&self.slot)
        }
    }

    impl Drop for Lease {
        fn drop(&mut self) {
            let mut counts = self.slot.gate.lock();
            if let Some(open) = counts.open.get_mut(&self.slot.owner) {
                open.threads.remove(&self.thread_id);
            }
        }
    }
}
