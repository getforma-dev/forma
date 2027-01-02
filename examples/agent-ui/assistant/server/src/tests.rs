//! What no browser test of the example waits for or sends: the day on which a pause is over, and a no of another client.

use std::sync::Arc;
use std::time::{Duration, SystemTime};

use forma_a2ui::{basic, Catalog};
use forma_ag_ui::types::ResumeEntry;
use serde_json::json;

use crate::agent::{is_yes, screen, Plans};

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
fn only_a_yes_cancels_whatever_client_it_comes_from() {
    let answered = |answer: serde_json::Value| {
        let entry: ResumeEntry = serde_json::from_value(answer).expect("an entry");
        is_yes(&entry)
    };
    for yes in [
        json!({ "interruptId": "a", "status": "resolved" }),
        json!({ "interruptId": "a", "status": "resolved", "payload": { "approved": true } }),
    ] {
        assert!(answered(yes.clone()), "{yes}");
    }
    for no in [
        json!({ "interruptId": "a", "status": "cancelled" }),
        json!({ "interruptId": "a", "status": "cancelled", "payload": { "approved": true } }),
        json!({ "interruptId": "a", "status": "resolved", "payload": { "approved": false } }),
        json!({ "interruptId": "a", "status": "resolved", "payload": { "approved": "false" } }),
        json!({ "interruptId": "a", "status": "resolved", "payload": false }),
        json!({ "interruptId": "a", "status": "resolved", "payload": "no" }),
        json!({ "interruptId": "a", "status": "resolved", "payload": {} }),
    ] {
        assert!(!answered(no.clone()), "{no}");
    }
}
