//! What a component's `@accessibility` is in the HTML: the table of `packages/a2ui/src/renderer/accessibility.ts`
//! (D33 in docs/design/agent-ui/ARCHITECTURE.md), held to the rows of `packages/a2ui/tests/fixtures/accessibility.json`.
//!
//! A server only adds attributes. Where a row takes one away, or joins the words on a control to its description, the
//! page does it when it has taken over.

use serde_json::Value;

use crate::eval::{Budget, Resolved};

/// The settings as the table takes them.
#[derive(Debug, Default, PartialEq, Eq)]
pub(super) struct Settings {
    pub(super) label: Option<String>,
    pub(super) description: Option<String>,
    pub(super) live: Option<&'static str>,
    pub(super) hidden: bool,
}

/// What the view itself says on the element that is named.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub(super) struct Named<'a> {
    pub(super) tag: &'a str,
    /// It has a role of its own.
    pub(super) has_role: bool,
    /// Its `alt` is there and empty: the picture is decoration.
    pub(super) empty_alt: bool,
}

/// Elements that have no role, or one that takes no name.
const NAMELESS: [&str; 18] = [
    "b", "code", "del", "div", "em", "i", "ins", "mark", "p", "pre", "s", "small", "span",
    "strong", "sub", "sup", "time", "u",
];

/// Whether an element is a picture, and whether it has no role or one that takes no name.
pub(super) fn kind_of(tag: &str) -> (bool, bool) {
    (tag == "img" || tag == "svg", NAMELESS.contains(&tag))
}

/// Attributes to add to an element, each with its value.
pub(super) type Attributes = Vec<(&'static str, String)>;

/// The attributes for the component's element, and for its control: the rows of the table that add one.
pub(super) fn attributes_of(settings: &Settings, named: Named<'_>) -> (Attributes, Attributes) {
    let mut control = Vec::new();
    let is_named = settings.label.is_some();
    if let Some(label) = &settings.label {
        control.push(("aria-label", label.clone()));
        // An empty one says that the picture is decoration.
        if named.empty_alt {
            control.push(("alt", label.clone()));
        }
    }
    if let Some(description) = &settings.description {
        control.push(("aria-description", description.clone()));
    }
    if !named.has_role {
        let (is_picture, is_nameless) = kind_of(named.tag);
        let has_words = is_named || settings.description.is_some();
        if is_named && is_picture {
            control.push(("role", "img".to_owned()));
        } else if has_words && is_nameless {
            control.push(("role", "group".to_owned()));
        }
    }
    let mut element = Vec::new();
    if let Some(live) = settings.live {
        element.push(("aria-live", live.to_owned()));
    }
    // What is kept from some is kept from all.
    if settings.hidden {
        element.push(("aria-hidden", "true".to_owned()));
        element.push(("inert", String::new()));
    }
    (element, control)
}

/// Reads what an agent sent. A text is trimmed, an empty one is none, and a number is its text. `frame` is what the
/// application calls the frame: a label that says the same is none, because nothing in a surface can say that it is one.
///
/// `None` when the budget of the drawing is spent.
pub(super) fn settings_of(value: &Resolved<'_>, frame: &str, budget: &Budget) -> Option<Settings> {
    if !value.is_object() {
        return Some(Settings::default());
    }
    // Both are counted, as they came, before either is looked at.
    let label = value.member("label").to_text().into_owned();
    let description = value.member("description").to_text().into_owned();
    budget.hand_over(&label)?;
    budget.hand_over(&description)?;
    let trimmed = |text: &str| {
        let text = text.trim_matches(crate::eval::is_space);
        (!text.is_empty()).then(|| text.to_owned())
    };
    let live = match value.member("live") {
        // Looked at and not copied: it may be as long as a message.
        Resolved::Json(Value::String(live)) => known_live(live),
        Resolved::Made(Value::String(live)) => known_live(&live),
        _ => None,
    };
    Some(Settings {
        // Trimmed first: what is around a label is often the only thing in it that is not ASCII.
        label: trimmed(&label).filter(|label| !may_be_alike(label, frame)),
        description: trimmed(&description),
        live,
        hidden: value.member("hidden").to_boolean(),
    })
}

fn known_live(live: &str) -> Option<&'static str> {
    let mut known = ["off", "polite", "assertive"].into_iter();
    known.find(|known| *known == live)
}

/// Whether a page may find that two names have the same letters and digits, whatever their case, their width and their
/// signs (`isAlike`).
///
/// A page compares them as Unicode writes them plainly (NFKC), which needs the tables of Unicode. So this is exact for
/// two names in ASCII, and says yes to every other pair: a label that is not ASCII, or beside a frame whose name is
/// not, is left to the page. A server must never write what a page would not have written, and the other way round
/// costs one attribute that comes a moment later.
fn may_be_alike(text: &str, frame: &str) -> bool {
    if text.is_empty() {
        return false;
    }
    if !text.is_ascii() || !frame.is_ascii() {
        return true;
    }
    let plain = |name: &str| -> Vec<u8> {
        let letters = name.bytes().filter(u8::is_ascii_alphanumeric);
        letters.map(|letter| letter.to_ascii_lowercase()).collect()
    };
    let wanted = plain(frame);
    !wanted.is_empty() && plain(text) == wanted
}

#[cfg(test)]
mod tests {
    use serde_json::{json, Map};

    use super::*;

    fn fixture() -> Value {
        let path = concat!(
            env!("CARGO_MANIFEST_DIR"),
            "/../../packages/a2ui/tests/fixtures/accessibility.json"
        );
        serde_json::from_str(&std::fs::read_to_string(path).expect("the fixture")).expect("JSON")
    }

    /// The attributes of a row that a server writes: those that are not taken away.
    fn added(row: &Value, on: &str) -> Map<String, Value> {
        let all = row[on].as_object().expect("attributes").iter();
        all.filter(|(_, value)| !value.is_null())
            .map(|(name, value)| (name.clone(), value.clone()))
            .collect()
    }

    fn written(attributes: Vec<(&'static str, String)>) -> Map<String, Value> {
        let all = attributes.into_iter();
        all.map(|(name, value)| (name.to_owned(), json!(value)))
            .collect()
    }

    fn named(row: &Value) -> Named<'_> {
        Named {
            tag: row["tag"].as_str().expect("a tag"),
            has_role: !row["role"].is_null(),
            empty_alt: row["alt"] == "",
        }
    }

    #[test]
    fn each_row_of_the_table_adds_what_the_page_adds() {
        let fixture = fixture();
        let rows = fixture["rows"].as_array().expect("rows");
        assert!(rows.len() >= 14);
        for row in rows {
            let sent = &row["settings"];
            let text = |name: &str| sent[name].as_str().map(str::to_owned);
            let settings = Settings {
                label: text("label"),
                description: text("description"),
                live: ["off", "polite", "assertive"]
                    .into_iter()
                    .find(|live| sent["live"] == *live),
                hidden: sent["hidden"] == true,
            };
            let (element, control) = attributes_of(&settings, named(row));
            assert_eq!(written(control), added(row, "control"), "{}", row["name"]);
            assert_eq!(written(element), added(row, "element"), "{}", row["name"]);
        }
    }

    #[test]
    fn the_elements_that_take_no_name_are_those_of_the_page() {
        assert_eq!(fixture()["nameless"], json!(NAMELESS));
    }

    #[test]
    fn what_an_agent_may_send_is_read_as_the_page_reads_it() {
        let fixture = fixture();
        let rows = fixture["sent"].as_array().expect("rows");
        assert!(rows.len() >= 13);
        for row in rows {
            let frame = row["frame"].as_str().expect("a frame");
            let settings = settings_of(&Resolved::Json(&row["sent"]), frame, &Budget::new());
            let (element, control) = attributes_of(&settings.expect("a full budget"), named(row));
            assert_eq!(written(control), added(row, "control"), "{}", row["name"]);
            assert_eq!(written(element), added(row, "element"), "{}", row["name"]);
        }
    }

    #[test]
    fn a_name_that_may_be_the_frames_is_never_written() {
        // Exact where both are ASCII.
        assert!(may_be_alike("assistant", "Assistant"));
        assert!(may_be_alike(" A-s-s.i.s.t.a.n.t! ", "Assistant"));
        assert!(!may_be_alike("Assistant 2", "Assistant"));
        assert!(!may_be_alike("Assist", "Assistant"));
        assert!(!may_be_alike("!", "***"));
        assert!(!may_be_alike("", "Assistant"));
        // Left to the page where it is not: these two are the frame's name to a page.
        assert!(may_be_alike("\u{ff21}ssistant", "Assistant"));
        assert!(may_be_alike("Assistant\u{3164}", "Assistant"));
        assert!(may_be_alike(
            "Name",
            "\u{30a2}\u{30b7}\u{30b9}\u{30bf}\u{30f3}\u{30c8}"
        ));
    }
}
