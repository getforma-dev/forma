//! A store in which somebody else writes to the thread between a request's look at it and its save, as another server
//! or another tab may. With `CHANGES=1` that happens once for each line on the standard input. For the tests of a page
//! that opens: an application has no use for it.

use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::Arc;

use forma_ag_ui::{BoxFuture, MemoryThreadStore, StoreError, Stored, Thread, ThreadStore};

#[derive(Default)]
pub(crate) struct Restless {
    threads: MemoryThreadStore,
    /// How many of the next saves find the thread changed.
    changes: Arc<AtomicUsize>,
}

impl Restless {
    pub(crate) fn at_each_line() -> Self {
        let store = Self::default();
        let changes = Arc::clone(&store.changes);
        // The thread ends with the process, or with the input.
        let lines = || std::io::stdin().lines().map_while(Result::ok);
        std::thread::spawn(move || {
            lines().for_each(|_| {
                changes.fetch_add(1, Ordering::SeqCst);
            });
        });
        store
    }
}

impl ThreadStore for Restless {
    fn load<'a>(
        &'a self,
        owner: &'a str,
        thread_id: &'a str,
    ) -> BoxFuture<'a, Result<Option<Stored>, StoreError>> {
        self.threads.load(owner, thread_id)
    }

    fn save<'a>(
        &'a self,
        owner: &'a str,
        thread_id: &'a str,
        over: Option<u64>,
        thread: &'a Thread,
    ) -> BoxFuture<'a, Result<u64, StoreError>> {
        Box::pin(async move {
            let one_less = |left: usize| left.checked_sub(1);
            let is_next = self
                .changes
                .fetch_update(Ordering::SeqCst, Ordering::SeqCst, one_less);
            if is_next.is_ok() {
                // The other one saves what is there, and the thread has another revision then.
                if let Some(Stored { thread, revision }) =
                    self.threads.load(owner, thread_id).await?
                {
                    self.threads
                        .save(owner, thread_id, Some(revision), &thread)
                        .await?;
                }
            }
            self.threads.save(owner, thread_id, over, thread).await
        })
    }

    fn delete<'a>(
        &'a self,
        owner: &'a str,
        thread_id: &'a str,
    ) -> BoxFuture<'a, Result<(), StoreError>> {
        self.threads.delete(owner, thread_id)
    }

    fn delete_owner<'a>(&'a self, owner: &'a str) -> BoxFuture<'a, Result<(), StoreError>> {
        self.threads.delete_owner(owner)
    }
}
