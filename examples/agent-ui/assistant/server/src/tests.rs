//! The day on which a pause is over, which no browser test waits for.

use std::sync::Arc;
use std::time::{Duration, SystemTime};

use forma_a2ui::{basic, Catalog};
use serde_json::json;

use crate::agent::{screen, Plans};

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
