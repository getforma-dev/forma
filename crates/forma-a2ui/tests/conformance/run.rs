//! Runs one case with a time limit, and finds the driver for it.

use std::sync::mpsc::{channel, RecvTimeoutError};
use std::thread;
use std::time::Duration;

use serde_json::Value;

use crate::suites::Case;
use crate::{agreement, answers, capabilities, catalogs, common_types, messages, surfaces};

/// How much a pass says.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum Pass {
    /// Something was refused, or compared.
    Checked,
    /// The case only expects that valid input is taken. Almost any implementation does that.
    Little,
}

pub(crate) type Verdict = Result<Pass, String>;
type Driver = fn(&Case) -> Verdict;

/// Long for any case that works: one that is not built yet may never end.
const TIME_LIMIT: Duration = Duration::from_secs(10);

/// The driver of a case: by its action, or for the specification's own cases by the schema of the file.
/// A ticket that makes more cases pass adds a line here.
fn driver(case: &Case) -> Result<Driver, String> {
    let schema = case.suite.get("schema").and_then(Value::as_str);
    let action = case.fields.get("action").and_then(Value::as_str);
    match (schema, action) {
        (None, Some("from_json")) => Ok(catalogs::from_json),
        (None, Some("validate_common_type")) => Ok(common_types::validate),
        (None, Some("validate" | "process_messages")) => Ok(surfaces::messages),
        (None, Some("renderer_state_turns")) => Ok(surfaces::turns),
        (None, Some("resolve_catalogs")) => Ok(agreement::resolve),
        (None, Some("process_renderer_message")) => Ok(answers::process),
        (None, Some("read_renderer_capabilities")) => Ok(capabilities::read),
        (Some("agent_capabilities.json"), None) => Ok(capabilities::declared),
        (Some("catalog_definition.json"), None) => Ok(catalogs::definition),
        (Some("agent_to_renderer.json"), None) => Ok(messages::judge),
        (Some("renderer_to_agent.json"), None) => Ok(answers::judge),
        _ => Err(format!("no driver for {action:?} and {schema:?}")),
    }
}

pub(crate) fn run(case: &Case) -> Verdict {
    limited(case, driver(case)?, TIME_LIMIT)
}

/// A panic or a case that does not end is a failure. The thread of one that does not end is left behind.
fn limited(case: &Case, driver: Driver, limit: Duration) -> Verdict {
    let (send, receive) = channel();
    let case = case.clone();
    let work = thread::spawn(move || {
        // The receiver is gone only when the limit has passed.
        let _ = send.send(driver(&case));
    });
    match receive.recv_timeout(limit) {
        Ok(verdict) => verdict,
        Err(RecvTimeoutError::Timeout) => Err(format!("did not end within {limit:?}")),
        Err(RecvTimeoutError::Disconnected) => match work.join() {
            Err(panic) => {
                let text = panic.downcast_ref::<String>().map(String::as_str);
                let text = text.or_else(|| panic.downcast_ref::<&str>().copied());
                Err(format!("panicked: {}", text.unwrap_or("without a text")))
            }
            Ok(()) => Err("ended without a verdict".to_owned()),
        },
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::suites::Rules;
    use serde_json::Map;

    #[test]
    fn a_crash_and_a_case_that_never_ends_are_failures() {
        let case = Case {
            name: "x".to_owned(),
            rules: Rules::None,
            fields: Map::new(),
            suite: Map::new(),
        };
        let second = Duration::from_secs(1);
        assert_eq!(
            limited(&case, |_| Ok(Pass::Checked), second),
            Ok(Pass::Checked)
        );
        let crashed = limited(&case, |_| panic!("the reason"), second);
        assert_eq!(crashed, Err("panicked: the reason".to_owned()));
        let hung = limited(
            &case,
            |_| loop {
                thread::park()
            },
            Duration::from_millis(50),
        );
        assert!(hung.is_err_and(|error| error.contains("did not end")));
        assert!(run(&case).is_err_and(|error| error.contains("no driver")));
    }
}
