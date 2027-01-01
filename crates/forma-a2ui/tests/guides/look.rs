//! The Rust of `docs/agent-ui/look.md`, word for word: the one line that makes a component a live region. What a person
//! then hears is for `e2e/agent-ui/guides.test.mjs`, in a browser.

use std::sync::Arc;

use forma_a2ui::basic::{self, Text};
use forma_a2ui::typed::{path, Accessibility, Live};
use forma_a2ui::{Catalog, Surface};
use serde_json::json;

/// The total. Whoever does not see the page hears each new one.
fn total() -> Text {
    Text::new().text(path("/total")).accessibility(Accessibility::new().live(Live::Polite))
}

#[test]
fn the_total_is_a_live_region_for_the_page() {
    let document = serde_json::from_str(basic::CATALOG).unwrap();
    let catalogs = [Arc::new(Catalog::from_json(&document).unwrap())];
    let mut surface = Surface::new("bill", &catalogs).unwrap();
    surface.add("root", total()).unwrap().data("/total", json!("24.15")).unwrap();
    let message = json!(surface.paint().unwrap());
    // The browser test of the guide draws a component with these words.
    assert_eq!(message["createSurface"]["components"][0]["@accessibility"], json!({ "live": "polite" }), "{message}");
}
