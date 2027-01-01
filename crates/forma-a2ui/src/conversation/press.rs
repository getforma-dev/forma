//! What a press brought, as a model is told it (AS-29).
//!
//! **A model is told what the model wrote and what the person typed. Everything else that a press brings is named,
//! and not told.** A context may be bound to a record that the application placed for the page alone, and a model that
//! is handed the context is handed that cell.
//!
//! It is decided from the offer as the thread kept it, when the request is taken: what stands on the surface by the
//! time somebody asks may be another screen.

use std::collections::BTreeMap;

use serde::Deserialize;
use serde_json::Value;

use crate::action::{DecodedAction, Offered};
use crate::agent::{one_line, quoted, APP, MAX_SHAPE};
use crate::eval::{parse_template, Part};
use crate::pointer;

/// The name under which a thread keeps, for each surface of its screen, the members of the data that hold something
/// of the application's.
pub(super) const PLACED: &str = "forma.conversation.placed";

/// For each surface of the screen, the members of its data that hold something of the application's.
pub(super) type Placed = BTreeMap<String, Vec<String>>;

pub(super) fn placed_of(kept: Option<&Value>) -> Placed {
    let placed = kept.and_then(|kept| Placed::deserialize(kept).ok());
    placed.unwrap_or_default()
}

/// The members of a surface's data that hold something of the application's, now that the screen wrote `model`.
///
/// A member holds nothing of it while the screen writes nothing there, or an empty text. Then what a page sends
/// back from there was typed. It stays so when the screen writes back what the page `returned`, as a screen does that
/// is drawn again while a person types. Anything else that the screen writes cannot be told from a record.
pub(super) fn placed_now(
    model: &Value,
    returned: Option<&BTreeMap<String, Value>>,
    before: Option<&Vec<String>>,
) -> Vec<String> {
    let members = model.as_object().into_iter().flatten();
    let is_placed = |(name, value): &(&String, &Value)| {
        let is_empty = value.is_null() || value.as_str() == Some("");
        let was_typed = before.is_some_and(|before| !before.contains(name));
        let is_echo = was_typed && returned.and_then(|it| it.get(*name)) == Some(value);
        !(is_empty || is_echo)
    };
    members
        .filter(is_placed)
        .map(|(name, _)| name.clone())
        .collect()
}

/// Whose surface a press was on.
pub(super) enum Whose<'a> {
    /// One that `Turn::write` wrote: what stands under `/app` is the application's, and all else the model's or the
    /// person's.
    Models,
    /// One of the application's own screen, with the members of its data that hold something of the application's.
    /// `None` when nobody knows them, or the page does not have the screen as the thread left it.
    Screens(Option<&'a [String]>),
}

/// The sentence for a model: the name of the press, the entries that it may be told with their values, and the names
/// of the others. No text of it ends its line, and the values are bounded as a shape is.
pub(super) fn sentence(press: &DecodedAction, offered: &Offered, whose: &Whose<'_>) -> String {
    let (mut told, mut named, mut long) = (Vec::new(), Vec::new(), Vec::new());
    let mut size = 0;
    // Only what came: an entry that stood for nothing is not in the context.
    for (entry, value) in &press.context {
        let offer = offered.context.get(entry);
        let is_told = offer.is_some_and(|offer| match whose {
            Whose::Models => !reads_app(offer, offered.rows.as_deref(), false),
            Whose::Screens(placed) => is_field(offer, *placed),
        });
        if !is_told {
            named.push(entry.as_str());
            continue;
        }
        let written = format!("{}:{}", quoted(entry), one_line(&value.to_string()));
        if size + written.len() > MAX_SHAPE {
            long.push(entry.as_str());
        } else {
            size += written.len();
            told.push(written);
        }
    }
    let mut says = format!("The person pressed {}", quoted(&press.name));
    if !told.is_empty() {
        says.push_str(&format!(" with {{{}}}", told.join(",")));
    }
    says.push('.');
    if !named.is_empty() {
        let names = names(&named);
        says.push_str(&format!(
            " It also brought {names}, from the application's data, which you are not shown."
        ));
    }
    if !long.is_empty() {
        let names = names(&long);
        says.push_str(&format!(
            " It also brought {names}, which is too long to tell you."
        ));
    }
    says
}

/// Some names of entries, each quoted, and how many more there are when they are too long together.
fn names(entries: &[&str]) -> String {
    let mut written = String::new();
    for (at, entry) in entries.iter().enumerate() {
        let next = quoted(entry);
        if written.len() + next.len() > MAX_SHAPE {
            return format!("{written} and {} more", entries.len() - at);
        }
        if at > 0 {
            written.push_str(", ");
        }
        written.push_str(&next);
    }
    written
}

/// Whether an entry is what a field of the screen holds: a binding and nothing else, to a member of the data where
/// the screen placed nothing.
fn is_field(offer: &Value, placed: Option<&[String]>) -> bool {
    let binding = offer.as_object().filter(|object| object.len() == 1);
    let path = binding.and_then(|object| object.get("@path")?.as_str());
    let member = path.filter(|path| path.starts_with('/'));
    let member = member.and_then(|path| pointer::parse(path).ok()?.into_iter().next());
    match (member, placed) {
        (Some(member), Some(placed)) => !placed.contains(&member),
        _ => false,
    }
}

/// Whether a value of an offer reads anything under `/app`, whichever way: by a path, in the arguments of a call at any
/// depth, or in a text with `${…}`. `rows` are the lists in whose rows the component stands, and `in_call` says that
/// the value is an argument of a call: there a text may be a template, whatever the function is called.
fn reads_app(value: &Value, rows: Option<&[String]>, in_call: bool) -> bool {
    match value {
        Value::String(text) => in_call && text.contains("${") && text_reads_app(text, rows),
        Value::Array(items) => items.iter().any(|item| reads_app(item, rows, in_call)),
        Value::Object(object) => {
            let path = object.get("@path");
            // A path that is no text is no binding that a page reads, and nobody can say what it is.
            if path.is_some_and(|path| path.as_str().is_none_or(|path| in_app(path, rows))) {
                return true;
            }
            let in_call = in_call || object.contains_key("@call");
            object
                .values()
                .any(|member| reads_app(member, rows, in_call))
        }
        _ => false,
    }
}

/// The same for a text with `${…}`. One that cannot be read is taken to read everything.
fn text_reads_app(text: &str, rows: Option<&[String]>) -> bool {
    let Ok(parts) = parse_template(text) else {
        return true;
    };
    parts.iter().any(|part| part_reads_app(part, rows))
}

fn part_reads_app(part: &Part, rows: Option<&[String]>) -> bool {
    match part {
        Part::Path(path) => in_app(path, rows),
        Part::Call(_, arguments) => arguments.iter().any(|(_, argument)| match argument {
            Part::Text(text) => text.contains("${") && text_reads_app(text, rows),
            argument => part_reads_app(argument, rows),
        }),
        _ => false,
    }
}

/// Whether a path leads into the application's data, or to an object that holds it. One that cannot be read does, and
/// so does one that goes on from a row that nobody knows.
fn in_app(path: &str, rows: Option<&[String]>) -> bool {
    let holds_app = |names: &[String]| names.first().is_none_or(|first| first == APP);
    if path.starts_with('/') {
        return pointer::parse(path).map_or(true, |names| holds_app(&names));
    }
    // From the row of a list: `.` and the empty path are the row itself.
    let own = if path == "." { "" } else { path };
    let (Ok(inside), Some(rows)) = (pointer::parse(&format!("/{own}")), rows) else {
        return true;
    };
    rows.is_empty()
        || rows.iter().any(|list| {
            let around = pointer::parse(list);
            around.map_or(true, |around| holds_app(&[around, inside.clone()].concat()))
        })
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;

    #[test]
    fn a_member_holds_nothing_of_the_application_while_the_screen_writes_nothing_or_what_was_typed()
    {
        let model = json!({ "draft": "", "note": null, "name": "Ann", "rows": [], "paid": false, "echo": "Tea" });
        // The first time nobody knows what a page has: only what is empty was not placed.
        let first = placed_now(&model, None, None);
        assert_eq!(first, ["echo", "name", "paid", "rows"]);
        // What the screen writes back as the page returned it stays the person's, if it was theirs before.
        let returned = BTreeMap::from([
            ("echo".to_owned(), json!("Tea")),
            ("name".to_owned(), json!("Ann")),
        ]);
        let before = vec!["name".to_owned()];
        let then = placed_now(&model, Some(&returned), Some(&before));
        assert_eq!(then, ["name", "paid", "rows"]);
        // A record in a field that was the person's is the application's from then on, whatever the page returns.
        let placed = json!({ "draft": "Invoice 7" });
        let returned = BTreeMap::from([("draft".to_owned(), json!("Tea"))]);
        assert_eq!(
            placed_now(&placed, Some(&returned), Some(&Vec::new())),
            ["draft"]
        );
        let returned = BTreeMap::from([("draft".to_owned(), json!("Invoice 7"))]);
        let before = vec!["draft".to_owned()];
        assert_eq!(
            placed_now(&placed, Some(&returned), Some(&before)),
            ["draft"]
        );
        assert_eq!(
            placed_of(Some(&json!({ "orders": ["name"] })))["orders"],
            ["name"]
        );
        assert!(placed_of(Some(&json!("no map"))).is_empty() && placed_of(None).is_empty());
    }

    fn press(context: Value) -> (DecodedAction, Offered) {
        let issued = crate::action::IssuedActions::default();
        let mut surface = crate::Surface::new("answer", &[catalog()]).unwrap();
        let action = json!({ "event": { "name": "go\u{2028}on", "context": context } });
        surface
            .component(
                "root",
                "Button",
                json!({ "child": "label", "action": action }),
            )
            .unwrap()
            .component("label", "Text", json!({ "text": "Go" }))
            .unwrap();
        let mut issued = issued;
        issued.issue(&surface);
        let sent: serde_json::Map<String, Value> = context
            .as_object()
            .unwrap()
            .iter()
            .map(|(name, value)| (name.clone(), value.clone()))
            .collect();
        let action = json!({ "name": "go\u{2028}on", "surfaceId": "answer", "sourceComponentId": "root",
            "timestamp": "2027-01-01T00:00:00Z", "context": sent });
        crate::action::decode_offered(&action, &issued, &[catalog()]).unwrap()
    }

    fn catalog() -> std::sync::Arc<crate::Catalog> {
        let document =
            include_str!("../../../../spec/vendor/a2ui/upstream/catalogs/basic/v1/catalog.json");
        let document: Value = serde_json::from_str(document).unwrap();
        std::sync::Arc::new(crate::Catalog::from_json(&document).unwrap())
    }

    #[test]
    fn a_sentence_ends_no_line_and_is_bounded_in_what_it_tells_and_in_what_it_names() {
        // A name and a value that would end the line stand as escapes.
        let (action, offered) = press(json!({ "how": "to\nday\u{202e}" }));
        assert_eq!(
            sentence(&action, &offered, &Whose::Models),
            "The person pressed \"go\\u2028on\" with {\"how\":\"to\\nday\\u202e\"}."
        );
        // More than a shape may hold is named as too long, and what fits beside it is told.
        let long = "x".repeat(MAX_SHAPE);
        let (action, offered) = press(json!({ "a": "short", "b": long, "c": 3 }));
        let says = sentence(&action, &offered, &Whose::Models);
        assert_eq!(
            says,
            "The person pressed \"go\\u2028on\" with {\"a\":\"short\",\"c\":3}. It also brought \"b\", which is too long to tell you."
        );
        // Very many names are counted, and not all written.
        let many: serde_json::Map<String, Value> = (0..40)
            .map(|n| (format!("{n:02}{}", "n".repeat(900)), json!(n)))
            .collect();
        let (action, offered) = press(Value::Object(many));
        let says = sentence(&action, &offered, &Whose::Screens(None));
        let written = says.matches("nnn\"").count();
        assert!(
            says.len() < MAX_SHAPE + 200 && written > 10,
            "{} {written}",
            says.len()
        );
        let rest = format!(" and {} more, from the application's data", 40 - written);
        assert!(
            says.contains(&rest),
            "{written} of 40 are written, and the others counted"
        );
        assert!(!says.contains('\n') && !says.contains('\u{2028}'));
    }

    #[test]
    fn what_reads_the_applications_data_is_found_at_any_depth_and_what_cannot_be_read_counts() {
        let root = [String::new()];
        let reads = |value: Value| reads_app(&value, Some(&root), false);
        let call = |value: Value| json!({ "@call": "anything", "args": { "value": value } });
        assert!(!reads(
            json!({ "a": [1, "${/app/x}", { "@path": "/mine" }] })
        ));
        assert!(reads(json!({ "a": [1, { "b": { "@path": "/app/x" } }] })));
        assert!(reads(json!({ "@path": 7 })), "a path that is no text");
        // In a call a text may be a template, whatever the function is called, and one that cannot be read reads all.
        assert!(reads(call(json!("${/app/x}"))));
        assert!(reads(call(json!(["deep", { "in": "${/app/x}" }]))));
        assert!(
            reads(call(json!("${/mine"))),
            "a template that does not end"
        );
        assert!(!reads(call(json!("${/mine/x} and \\${/app/x}"))));
        assert!(!reads(call(json!("no template: /app/x"))));
        // A field of the screen is a binding and nothing else, to a member where the screen placed nothing.
        let placed = ["name".to_owned()];
        assert!(is_field(&json!({ "@path": "/question" }), Some(&placed)));
        assert!(is_field(&json!({ "@path": "/question/0" }), Some(&placed)));
        for other in [
            json!({ "@path": "/name" }),
            json!({ "@path": "/name/first" }),
            json!({ "@path": "question" }),
            json!({ "@path": "/" }),
            json!({ "@path": "/question", "more": 1 }),
            json!("written out"),
            call(json!({ "@path": "/question" })),
        ] {
            assert!(!is_field(&other, Some(&placed)), "{other}");
        }
        assert!(!is_field(&json!({ "@path": "/question" }), None));
    }

    #[test]
    fn a_path_is_in_the_applications_data_by_where_it_ends_up_and_in_doubt_it_is() {
        let root = [String::new()];
        let mine = ["/mine/rows".to_owned()];
        let apps = ["/app/plants".to_owned()];
        let both = [String::new(), "/app/plants".to_owned()];
        for (path, rows, expected) in [
            ("/how", Some(&root[..]), false),
            ("/mine/app", Some(&root[..]), false),
            ("/application", Some(&root[..]), false),
            ("/app", Some(&root[..]), true),
            ("/app/plants/0/name", Some(&root[..]), true),
            ("//app//plants", Some(&root[..]), true),
            // The whole data holds it.
            ("/", Some(&root[..]), true),
            ("", Some(&root[..]), true),
            (".", Some(&root[..]), true),
            // Without a first slash it goes on from the row, and outside of a list from the top.
            ("name", Some(&root[..]), false),
            ("app/plants", Some(&root[..]), true),
            ("name", Some(&mine[..]), false),
            ("app", Some(&mine[..]), false),
            (".", Some(&mine[..]), false),
            ("name", Some(&apps[..]), true),
            (".", Some(&apps[..]), true),
            ("name", Some(&both[..]), true),
            ("/how", Some(&apps[..]), false),
            // What cannot be read, and a row that nobody knows.
            ("/a~2b", Some(&root[..]), true),
            ("a~2b", Some(&root[..]), true),
            ("/__proto__/app", Some(&root[..]), true),
            ("name", None, true),
            ("name", Some(&[][..]), true),
            ("/how", None, false),
        ] {
            assert_eq!(in_app(path, rows), expected, "{path:?} in {rows:?}");
        }
    }
}
