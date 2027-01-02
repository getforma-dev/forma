//! What no browser test of the example waits for or sends: the day on which a pause is over, and a no of another client.

use std::sync::Arc;
use std::time::{Duration, SystemTime};

use forma_a2ui::{basic, Catalog};
use forma_ag_ui::types::Interrupt;
use forma_ag_ui::Answer;
use serde_json::{json, Value};

use crate::agent::{agreed, screen, Plans};

#[test]
fn a_subscription_counts_again_on_the_day_until_which_it_was_paused() {
    let document = serde_json::from_str(basic::CATALOG).expect("the catalog is JSON");
    let catalogs = [Arc::new(Catalog::from_json(&document).expect("a catalog"))];
    let plans = json!({ "plans": [
        { "name": "Gym", "cents": 29_00, "paused": "2027-01-12" },
        { "name": "Films", "cents": 13_99, "paused": "" },
    ] });
    let plans: Plans = serde_json::from_value(plans).expect("the state of a thread");
    let shown = |day: u64| {
        // The last second of this day of January 2027, in UTC.
        let now = SystemTime::UNIX_EPOCH + Duration::from_secs(1_798_761_600 + day * 86_400 - 1);
        let surface = screen(&plans, now, &catalogs).expect("a screen").paint().expect("a message");
        serde_json::to_string(&surface).expect("JSON")
    };
    for day in [10, 11] {
        assert!(shown(day).contains("2 subscriptions, 13.99 a month"), "{}", shown(day));
        assert!(shown(day).contains("paused until 2027-01-12"));
    }
    for day in [12, 13] {
        assert!(shown(day).contains("2 subscriptions, 42.99 a month"), "{}", shown(day));
        assert!(!shown(day).contains("paused until"));
    }
}

#[test]
fn a_no_changes_nothing_whatever_client_it_comes_from() {
    let answered = |reason: &str, answer: &Value| {
        let interrupt = Interrupt { reason: reason.to_owned(), ..Interrupt::default() };
        let entry = serde_json::from_value(answer.clone()).expect("an entry");
        agreed(&Answer { interrupt, entry })
    };
    let resolved = |payload: Value| json!({ "interruptId": "a", "status": "resolved", "payload": payload });
    // A subscription is cancelled for a yes and for nothing else.
    for yes in [json!({ "interruptId": "a", "status": "resolved" }), resolved(json!({ "approved": true }))] {
        assert!(answered("approval", &yes), "{yes}");
    }
    for no in [
        json!({ "interruptId": "a", "status": "cancelled" }),
        json!({ "interruptId": "a", "status": "cancelled", "payload": { "approved": true } }),
        resolved(json!({ "approved": false })),
        resolved(json!({ "approved": "false" })),
        resolved(json!(false)),
        resolved(json!("no")),
        resolved(json!({})),
    ] {
        assert!(!answered("approval", &no), "{no}");
    }
    // It is paused for the day that was entered, and asked about once more for an entry without one. A no is neither.
    let beside_a_yes = json!({ "approved": true, "day": "2027-01-12" });
    for entered in [json!({ "day": "2027-01-12" }), json!({ "day": "" }), beside_a_yes] {
        assert!(answered("input", &resolved(entered.clone())), "{entered}");
    }
    for no in [
        json!({ "interruptId": "a", "status": "cancelled" }),
        resolved(json!({ "approved": false })),
        resolved(json!({ "approved": false, "day": "2027-01-12" })),
        resolved(json!({ "approved": "false", "day": "2027-01-12" })),
        resolved(json!({ "approved": "no", "day": "2027-01-12" })),
        resolved(json!({ "approved": 0, "day": "2027-01-12" })),
        resolved(json!({ "approved": null, "day": "2027-01-12" })),
    ] {
        assert!(!answered("input", &no), "{no}");
    }
}
