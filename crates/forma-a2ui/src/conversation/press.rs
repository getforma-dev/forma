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

use crate::action::{DecodedAction, IssuedActions, Offered};
use crate::agent::{one_line, quoted, APP, MAX_SHAPE};
use crate::check::holds_binding;
use crate::eval::{parse_template, Part};
use crate::pointer;
use crate::surface::Surface;

/// The name under which a thread keeps its [`Placed`].
pub(super) const PLACED: &str = "forma.conversation.placed";

/// How many surfaces a thread keeps that of, how many members of one, and how long the name of a member may be. Past
/// the first the record of a surface that the screen does not make goes, and nothing on it is told. Past the other two
/// every member of the surface counts as the application's.
const MAX_SURFACES: usize = 64;
const MAX_NAMED: usize = 100;
const MAX_NAME: usize = 64;

/// The functions whose answer is made of their arguments alone, and that read no argument as a template. What any other
/// function reads is its own business: one of the application's may take whatever the page has. A catalog
/// that gives one of these names to a function of its own vouches for it.
const PLAIN: &[&str] = &[
    "@index",
    "required",
    "regex",
    "length",
    "numeric",
    "email",
    "formatNumber",
    "formatCurrency",
    "formatDate",
    "pluralize",
    "and",
    "or",
    "not",
];
/// The function that reads the text of its argument as a template, after the argument was worked out.
const TEMPLATE: &str = "formatString";

/// For each surface of the screen, the members of its data that have held something of the application's since the
/// thread has had the surface. `None` for a surface with more of them than a record names, and for one that
/// `Turn::write` wrote too: all of its data is taken for the application's.
pub(super) type Placed = BTreeMap<String, Option<Vec<String>>>;

pub(super) fn placed_of(kept: Option<&Value>) -> Placed {
    let placed = kept.and_then(|kept| Placed::deserialize(kept).ok());
    placed.unwrap_or_default()
}

/// The members of a surface that the record has, if it has the surface and can name them.
pub(super) fn members<'a>(placed: &'a Placed, surface_id: &str) -> Option<&'a [String]> {
    placed.get(surface_id)?.as_deref()
}

/// Notes a surface as the screen makes it, for a page that `returned` this of its data.
///
/// A member that a button brings and the screen did not write counts as the application's: nobody can say what comes
/// to stand there.
pub(super) fn note_screen(
    placed: &mut Placed,
    surface: &Surface,
    returned: Option<&BTreeMap<String, Value>>,
) {
    let model = surface.model();
    note(placed, surface.id(), &model, returned);
    let mut offers = IssuedActions::default();
    offers.issue(surface);
    let brought = offers.entries().filter_map(member_of);
    let unwritten = brought.filter(|member| model.get(member).is_none());
    add(placed, surface.id(), unwritten.collect());
}

/// Notes that `Turn::write` wrote on a surface. Should it be the screen's, now or later, nobody can say of a member who
/// wrote it, and a page may show the button of the one with the data of the other.
///
/// Says whether the record is new: then it has to be saved before a page gets what was written.
pub(super) fn note_model(placed: &mut Placed, surface_id: &str, screen: &[String]) -> bool {
    let before = placed.insert(surface_id.to_owned(), None);
    bound(placed, &[screen, &[surface_id.to_owned()]].concat());
    before != Some(None)
}

/// Notes what the screen wrote into the data of a surface: `model`, on a page that `returned` this for it.
///
/// A member holds nothing of the application's while the screen writes nothing there, or an empty text. Then what a
/// page sends back from there was typed. It stays so when the screen writes back what the page returned, as a screen
/// does that is drawn again while a person types. Anything else that the screen writes cannot be told from a record,
/// **and the member counts as the application's from then on**: a page may still show the surface as it was, and what
/// such a page brings from there is the record.
pub(super) fn note(
    placed: &mut Placed,
    surface_id: &str,
    model: &Value,
    returned: Option<&BTreeMap<String, Value>>,
) {
    let before = placed.get(surface_id).and_then(Option::as_ref);
    let now = placed_now(model, returned, before);
    add(placed, surface_id, now);
}

/// Adds members of a surface to those that are the application's, which they stay.
fn add(placed: &mut Placed, surface_id: &str, members: Vec<String>) {
    let record = placed.entry(surface_id.to_owned());
    let record = record.or_insert_with(|| Some(Vec::new()));
    let Some(names) = record else {
        return;
    };
    names.extend(members);
    names.sort_unstable();
    names.dedup();
    if names.len() > MAX_NAMED || names.iter().any(|name| name.len() > MAX_NAME) {
        *record = None;
    }
}

/// Lets the record of surfaces go that are not among `made`, when a thread has had very many: a press on one of
/// them is told nothing of.
pub(super) fn bound(placed: &mut Placed, made: &[String]) {
    let gone: Vec<String> = placed
        .keys()
        .filter(|id| !made.contains(id))
        .cloned()
        .collect();
    let over = placed.len().saturating_sub(MAX_SURFACES);
    for id in gone.into_iter().take(over) {
        placed.remove(&id);
    }
}

/// The members of a surface's data that hold something of the application's now.
fn placed_now(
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
    Models {
        /// Whether the page has the thread's last run. One that has not may show the surface as it was, where the
        /// same button was bound to something else.
        is_current: bool,
    },
    /// One of the application's own screen.
    Screens {
        /// The members of its data that have held something of the application's. `None` when nobody knows them.
        placed: Option<&'a [String]>,
        /// What the page returned of its data, where the surface is one that returns it. An older page may have the
        /// same button bound to something else, and then it brings another value than stands at the member.
        returned: Option<BTreeMap<String, Value>>,
    },
}

impl Whose<'_> {
    /// Whether a model may be told the `value` that a press brought for what this offer has as `written`.
    fn tells(&self, written: &Value, rows: Option<&[String]>, value: &Value) -> bool {
        match self {
            // What is written out came back as it was written, whatever the page shows.
            Self::Models { is_current } => {
                (*is_current || !holds_binding(written)) && !reads_app(written, rows, false)
            }
            // A text alone is typed. What a person picks is a list, and its words are the application's.
            Self::Screens { placed, returned } => {
                value.is_string()
                    && is_field(written, *placed)
                    && returned.as_ref().is_none_or(|data| {
                        member_of(written).and_then(|member| data.get(&member)) == Some(value)
                    })
            }
        }
    }
}

/// The sentence for a model: the name of the press, the entries that it may be told with their values, and the names
/// of the others. No text of it ends its line, and the values are bounded as a shape is.
///
/// `offered` is every offer that the press fits. Nobody can say which of them was used, so an entry is told when each of
/// them lets it be told.
pub(super) fn sentence(press: &DecodedAction, offered: &[Offered], whose: &Whose<'_>) -> String {
    let (mut told, mut named, mut long) = (Vec::new(), Vec::new(), Vec::new());
    let mut size = 0;
    // Only what came: an entry that stood for nothing is not in the context.
    for (entry, value) in &press.context {
        let tells = |offer: &Offered| {
            let written = offer.context.get(entry);
            written.is_some_and(|written| whose.tells(written, offer.rows.as_deref(), value))
        };
        if offered.is_empty() || !offered.iter().all(tells) {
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

/// The member of the data that an entry is bound to, when it is a binding and nothing else, and to the whole member: a
/// part of one is a part of what a person picked, or of a record.
fn member_of(offer: &Value) -> Option<String> {
    let binding = offer.as_object().filter(|object| object.len() == 1)?;
    let path = binding.get("@path")?.as_str()?;
    let path = Some(path).filter(|path| path.starts_with('/'))?;
    let [member] = <[String; 1]>::try_from(pointer::parse(path).ok()?).ok()?;
    Some(member)
}

/// Whether an entry is what a field of the screen holds: bound to a member of the data where the screen placed nothing.
fn is_field(offer: &Value, placed: Option<&[String]>) -> bool {
    let member = member_of(offer).filter(|member| member != APP);
    member.is_some_and(|member| placed.is_some_and(|placed| !placed.contains(&member)))
}

/// Whether a value of an offer reads anything under `/app`, whichever way: by a path, in the arguments of a call at any
/// depth, or in a text with `${…}`. `rows` are the lists in whose rows the component stands, and `in_call` says that
/// the value is an argument of a call: there a text may be a template.
///
/// A call whose template is not written out reads everything, and so does one of a function that is not known here.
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
            let called = object.get("@call");
            if called.is_some_and(|name| !is_known(name.as_str().unwrap_or_default())) {
                return true;
            }
            let is_template = called.is_some_and(|name| name == TEMPLATE);
            let arguments = object.get("args").filter(|_| is_template);
            if arguments.is_some_and(holds_binding) {
                return true;
            }
            let in_call = in_call || called.is_some();
            object
                .values()
                .any(|member| reads_app(member, rows, in_call))
        }
        _ => false,
    }
}

/// Whether it is known here what a function reads.
fn is_known(name: &str) -> bool {
    name == TEMPLATE || PLAIN.contains(&name)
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
        Part::Call(name, _) if !is_known(name) => true,
        Part::Call(name, arguments) => arguments.iter().any(|(_, argument)| match argument {
            Part::Text(text) => text.contains("${") && text_reads_app(text, rows),
            Part::Path(_) | Part::Call(..) if name == TEMPLATE => true,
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
        let mut placed = Placed::new();
        let model = json!({ "draft": "", "note": null, "name": "Ann", "rows": [], "paid": false, "echo": "Tea" });
        // The first time nobody knows what a page has: only what is empty was not placed.
        note(&mut placed, "orders", &model, None);
        assert_eq!(
            members(&placed, "orders").unwrap(),
            ["echo", "name", "paid", "rows"]
        );
        assert_eq!(members(&placed, "other"), None);
        // What the screen writes back as the page returned it stays the person's, if it was theirs before.
        let typed = json!({ "draft": "Tea", "note": "Milk", "name": "Ann" });
        let returned = BTreeMap::from([
            ("draft".to_owned(), json!("Tea")),
            ("name".to_owned(), json!("Ann")),
        ]);
        note(&mut placed, "orders", &typed, Some(&returned));
        assert_eq!(
            members(&placed, "orders").unwrap(),
            ["echo", "name", "note", "paid", "rows"]
        );
        // A record in a field that was the person's is the application's from then on: also when the screen empties
        // the field again, and when a page returns the record. A page may still show the surface as it was.
        let record = json!({ "draft": "Invoice 7" });
        note(&mut placed, "orders", &record, Some(&returned));
        note(&mut placed, "orders", &json!({ "draft": "" }), None);
        let returned = BTreeMap::from([("draft".to_owned(), json!("Invoice 7"))]);
        note(&mut placed, "orders", &record, Some(&returned));
        assert!(members(&placed, "orders")
            .unwrap()
            .contains(&"draft".to_owned()));
        // The record is read back as it is kept, and what is no record is none.
        assert_eq!(placed_of(Some(&json!(placed))), placed);
        assert!(placed_of(Some(&json!("no map"))).is_empty() && placed_of(None).is_empty());
    }

    #[test]
    fn a_record_of_what_was_placed_is_bounded_and_past_its_bounds_nothing_is_the_persons() {
        // More members than a record names, or one with a very long name: all of the surface is the application's,
        // and stays so.
        let many: serde_json::Map<String, Value> = (0..=MAX_NAMED)
            .map(|n| (format!("m{n}"), json!(n)))
            .collect();
        let long = json!({ "n".repeat(MAX_NAME + 1): 1 });
        for model in [Value::Object(many), long] {
            let mut placed = Placed::new();
            note(&mut placed, "wide", &model, None);
            assert_eq!(placed.get("wide"), Some(&None));
            note(&mut placed, "wide", &json!({ "draft": "" }), None);
            assert_eq!(members(&placed, "wide"), None);
        }
        // Very many surfaces: those that the screen does not make go first, and then nothing of them is known.
        let mut placed = Placed::new();
        for n in 0..MAX_SURFACES + 5 {
            note(&mut placed, &format!("s{n:03}"), &json!({ "a": 1 }), None);
        }
        let made = ["s000".to_owned(), "s068".to_owned()];
        bound(&mut placed, &made);
        assert_eq!(placed.len(), MAX_SURFACES);
        assert!(members(&placed, "s000").is_some() && members(&placed, "s068").is_some());
        // So they do when a model writes on one more, which is then nobody's for good.
        assert!(note_model(&mut placed, "a", &made));
        assert!(!note_model(&mut placed, "a", &made));
        assert_eq!(placed.len(), MAX_SURFACES);
        assert!(members(&placed, "s000").is_some() && members(&placed, "s068").is_some());
        note(&mut placed, "a", &json!({ "draft": "" }), None);
        assert_eq!(placed.get("a"), Some(&None));
        assert_eq!(members(&placed, "s001"), None);
    }

    const CURRENT: Whose<'_> = Whose::Models { is_current: true };

    fn press(context: Value) -> (DecodedAction, Vec<Offered>) {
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
            sentence(&action, &offered, &CURRENT),
            "The person pressed \"go\\u2028on\" with {\"how\":\"to\\nday\\u202e\"}."
        );
        // More than a shape may hold is named as too long, and what fits beside it is told.
        let long = "x".repeat(MAX_SHAPE);
        let (action, offered) = press(json!({ "a": "short", "b": long, "c": 3 }));
        let says = sentence(&action, &offered, &CURRENT);
        assert_eq!(
            says,
            "The person pressed \"go\\u2028on\" with {\"a\":\"short\",\"c\":3}. It also brought \"b\", which is too long to tell you."
        );
        // Very many names are counted, and not all written.
        let many: serde_json::Map<String, Value> = (0..40)
            .map(|n| (format!("{n:02}{}", "n".repeat(900)), json!(n)))
            .collect();
        let (action, offered) = press(Value::Object(many));
        let whose = Whose::Screens {
            placed: None,
            returned: None,
        };
        let says = sentence(&action, &offered, &whose);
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
        let calls = |name: &str, value: Value| json!({ "@call": name, "args": { "value": value } });
        let call = |value: Value| calls("formatString", value);
        assert!(!reads(
            json!({ "a": [1, "${/app/x}", { "@path": "/mine" }] })
        ));
        assert!(reads(json!({ "a": [1, { "b": { "@path": "/app/x" } }] })));
        assert!(reads(json!({ "@path": 7 })), "a path that is no text");
        // In a call a text may be a template, and one that cannot be read reads all.
        assert!(reads(call(json!("${/app/x}"))));
        assert!(reads(call(json!(["deep", { "in": "${/app/x}" }]))));
        assert!(
            reads(call(json!("${/mine"))),
            "a template that does not end"
        );
        assert!(!reads(call(json!("${/mine/x} and \\${/app/x}"))));
        assert!(!reads(call(json!("no template: /app/x"))));
        assert!(reads(calls("required", json!("${/app/x}"))));
        // A template that is made in the page may be any.
        let mine = || json!({ "@path": "/mine/x" });
        assert!(reads(call(mine())));
        assert!(reads(call(call(json!("\\${/app/x}")))));
        assert!(reads(call(json!("${formatString(value: ${/mine/x})}"))));
        assert!(reads(call(json!(
            "${formatString(value: formatString(value: 'x'))}"
        ))));
        assert!(!reads(call(json!(
            "${formatString(value: 'x ${/mine/x}')}"
        ))));
        // Any other function of the Basic Catalog makes its answer of its arguments.
        assert!(!reads(calls("formatNumber", mine())));
        assert!(!reads(call(json!("${formatNumber(value: ${/mine/x})}"))));
        assert!(!reads(json!({ "@call": "@index" })));
        // What one of the application's own reads is not known, whatever it is given.
        assert!(reads(calls("lookUp", json!("/app/x"))));
        assert!(reads(call(json!("${lookUp(value: 'x')}"))));
        assert!(
            reads(json!({ "@call": 7 })),
            "a function whose name is no text"
        );
        // A field of the screen is a binding and nothing else, to a member where the screen placed nothing.
        let placed = ["name".to_owned()];
        assert!(is_field(&json!({ "@path": "/question" }), Some(&placed)));
        for other in [
            // A part of a member is a part of what was picked there, or of a record.
            json!({ "@path": "/question/0" }),
            json!({ "@path": "/app" }),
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

    /// Two actions of one table that raise the same name, each with its own context.
    #[test]
    fn a_press_that_fits_two_offers_is_told_only_what_both_of_them_let_be_told() {
        let document: Value = serde_json::from_str(include_str!("../data/catalog.json")).unwrap();
        let catalog = std::sync::Arc::new(crate::Catalog::from_json(&document).unwrap());
        let event = |by: &str| json!({ "event": { "name": "go", "context": { "by": { "@path": by }, "lit": "yes" } } });
        for (more, sort) in [
            ("/mine", "/app/t/rows/0/name"),
            ("/app/t/rows/0/name", "/mine"),
            ("/mine", "/mine"),
        ] {
            let mut surface = Surface::new("answer", std::slice::from_ref(&catalog)).unwrap();
            let table = json!({ "title": "People", "data": { "@path": "/app/t" }, "more": event(more), "sort": event(sort) });
            surface.component("root", "Table", table).unwrap();
            let mut issued = IssuedActions::default();
            issued.issue(&surface);
            let action = json!({ "name": "go", "surfaceId": "answer", "sourceComponentId": "root",
                "timestamp": "2027-01-01T00:00:00Z", "context": { "by": "Ann Secret", "lit": "yes" } });
            let taken =
                crate::action::decode_offered(&action, &issued, std::slice::from_ref(&catalog));
            let (action, offered) = taken.unwrap();
            assert_eq!(offered.len(), 2);
            let says = sentence(&action, &offered, &CURRENT);
            let is_told = (more, sort) == ("/mine", "/mine");
            assert_eq!(says.contains("Ann Secret"), is_told, "{says}");
            assert!(says.contains(r#""lit":"yes""#), "{says}");
        }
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
