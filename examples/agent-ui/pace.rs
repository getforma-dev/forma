//! The pace of an agent by rules, which would else be done before a person looks: a pause after each step. With
//! `STEP=1` a step is a line on the standard input, so that whoever starts the server is the clock.

use std::sync::Arc;
use std::time::Duration;

use tokio::sync::Semaphore;

/// How long an agent waits after one step, when nobody else is its clock.
const PAUSE: Duration = Duration::from_millis(350);

#[derive(Clone)]
pub(crate) struct Pace(Option<Arc<Semaphore>>);

impl Pace {
    pub(crate) fn from_env() -> Self {
        if std::env::var_os("STEP").is_none() {
            return Self(None);
        }
        let steps = Arc::new(Semaphore::new(0));
        let lines = || std::io::stdin().lines().map_while(Result::ok);
        // The thread ends with the process, or with the input.
        std::thread::spawn({
            let steps = Arc::clone(&steps);
            move || lines().for_each(|_| steps.add_permits(1))
        });
        Self(Some(steps))
    }

    /// Waits for the next step.
    pub(crate) async fn step(&self) {
        match &self.0 {
            None => tokio::time::sleep(PAUSE).await,
            Some(steps) => {
                if let Ok(step) = steps.acquire().await {
                    step.forget();
                }
            }
        }
    }
}
