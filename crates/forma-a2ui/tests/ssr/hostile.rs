//! Hostile strings in every setting of every component, by a table that is made from the catalogs themselves: a
//! setting that a catalog gains is tested without anybody remembering it (AS-1, AS-12).

use std::collections::BTreeSet;

use serde_json::{json, Map, Value};

use crate::support::{
    basic_document, block_text, reports_document, tags_of, tree_of, Stage, Tag, BASIC,
};

/// Markup, the end of every element that reads text, an attribute that ends early, and a mark of the walker.
const HOSTILE: &str = "\"><script>alert(1)</script><img src=x onerror=alert(2)> ' onfocus='x' </textarea></title></style><!--/f:l0--> &amp; javascript:alert(3)";
/// What stands in the HTML for the start of it, in a text and in an attribute.
const AS_TEXT: &str = "&gt;&lt;script&gt;alert(1)&lt;/script&gt;&lt;img src=x onerror=alert(2)&gt;";
const PLAIN: &str = "word";

/// The plainest value that a schema takes. `leaf` is the id of a component that is there.
fn plain(schema: &Value, definitions: &Value, leaf: &str) -> Value {
    if let Some(reference) = schema.get("$ref").and_then(Value::as_str) {
        let name = reference.rsplit('/').next().unwrap_or_default();
        return match name {
            "DynamicString" => json!(PLAIN),
            "DynamicNumber" => json!(1),
            "DynamicBoolean" => json!(true),
            "DynamicStringList" => json!([PLAIN]),
            "DynamicValue" => json!([1, 2]),
            "Child" | "ComponentId" => json!(leaf),
            "ChildList" => json!([leaf]),
            "Action" => json!({ "event": { "name": "go" } }),
            own => plain(&definitions[own], definitions, leaf),
        };
    }
    // A text that is held to the form of a date, by a rule beside its type.
    if schema.get("allOf").is_some() && schema.to_string().contains(r#""format":"date""#) {
        return json!("2026-12-24");
    }
    for union in ["oneOf", "anyOf", "allOf"] {
        if let Some(first) = schema.get(union).and_then(|members| members.get(0)) {
            return plain(first, definitions, leaf);
        }
    }
    if let Some(first) = schema.get("enum").and_then(|values| values.get(0)) {
        return first.clone();
    }
    match schema.get("type").and_then(Value::as_str) {
        Some("number" | "integer") => json!(1),
        Some("boolean") => json!(true),
        Some("array") => json!([plain(&schema["items"], definitions, leaf)]),
        Some("object") => {
            let properties = schema["properties"]
                .as_object()
                .cloned()
                .unwrap_or_default();
            let filled = properties
                .iter()
                .map(|(name, schema)| (name.clone(), plain(schema, definitions, leaf)));
            Value::Object(filled.collect())
        }
        _ => match schema.get("format").and_then(Value::as_str) {
            Some("date") => json!("2026-12-24"),
            Some("date-time") => json!("2026-12-24T10:00:00Z"),
            Some("time") => json!("10:00"),
            _ => json!(PLAIN),
        },
    }
}

/// A place in a component where an agent may put a text, as a JSON pointer, and whether it may also be bound.
#[derive(Debug, Clone, PartialEq, Eq, PartialOrd, Ord)]
struct Place {
    pointer: String,
    literal: bool,
    bound: bool,
}

fn places(schema: &Value, definitions: &Value, pointer: &str, into: &mut BTreeSet<Place>) {
    fn add(into: &mut BTreeSet<Place>, pointer: String, literal: bool, bound: bool) {
        into.insert(Place {
            pointer,
            literal,
            bound,
        });
    }
    if let Some(reference) = schema.get("$ref").and_then(Value::as_str) {
        match reference.rsplit('/').next().unwrap_or_default() {
            "DynamicString" => add(into, pointer.to_owned(), true, true),
            "DynamicStringList" => {
                add(into, format!("{pointer}/0"), true, true);
                add(into, pointer.to_owned(), false, true);
            }
            // Bound to a place that holds a text, each of them takes one.
            "DynamicNumber" | "DynamicBoolean" | "DynamicValue" | "DataBinding" => {
                add(into, pointer.to_owned(), false, true);
            }
            "Child" | "ComponentId" | "ChildList" | "Action" | "FunctionCall" | "Checkable" => {}
            own => places(&definitions[own], definitions, pointer, into),
        }
        return;
    }
    for union in ["oneOf", "anyOf", "allOf"] {
        for member in schema
            .get(union)
            .and_then(Value::as_array)
            .into_iter()
            .flatten()
        {
            places(member, definitions, pointer, into);
        }
    }
    match schema.get("type").and_then(Value::as_str) {
        Some("string") if schema.get("enum").is_none() && schema.get("format").is_none() => {
            add(into, pointer.to_owned(), true, false);
        }
        Some("array") => places(&schema["items"], definitions, &format!("{pointer}/0"), into),
        Some("object") => {
            for (name, schema) in schema["properties"].as_object().into_iter().flatten() {
                places(schema, definitions, &format!("{pointer}/{name}"), into);
            }
        }
        _ => {}
    }
}

/// The settings of a component, from every part of its schema.
fn settings(schema: &Value) -> Map<String, Value> {
    let parts = std::iter::once(schema).chain(
        schema
            .get("allOf")
            .and_then(Value::as_array)
            .into_iter()
            .flatten(),
    );
    let mut all = Map::new();
    for part in parts {
        for (name, schema) in part
            .get("properties")
            .and_then(Value::as_object)
            .into_iter()
            .flatten()
        {
            if name != "component" {
                all.insert(name.clone(), schema.clone());
            }
        }
    }
    all
}

fn is_checkable(schema: &Value) -> bool {
    let parts = schema.get("allOf").and_then(Value::as_array);
    parts.into_iter().flatten().any(|part| {
        part["$ref"]
            .as_str()
            .is_some_and(|reference| reference.ends_with("/Checkable"))
    })
}

/// The shape of some HTML: each element with the names of its attributes, and the classes and styles as they stand.
fn shape(html: &str) -> Vec<(String, Vec<String>)> {
    let tags: Vec<Tag> = tags_of(html);
    let named = |tag: &Tag| {
        let names = tag
            .attributes
            .iter()
            .map(|(name, value)| match name.as_str() {
                "class" | "style" => format!("{name}={value}"),
                _ => name.clone(),
            });
        (tag.name.clone(), names.collect())
    };
    tags.iter().map(named).collect()
}

struct Tried {
    /// How many texts were put somewhere, and in how many of those the text is in the HTML.
    placed: usize,
    seen: BTreeSet<String>,
}

/// Draws one component with a text at one place, plainly and hostile, and holds the two to one shape.
fn try_place(
    stage: &Stage,
    catalog_id: &str,
    name: &str,
    plainest: &Value,
    pointer: &str,
    value: &dyn Fn(&str) -> (Value, Value),
    tried: &mut Tried,
) {
    let draw = |text: &str| {
        let (written, data) = value(text);
        let mut component = plainest.clone();
        // A place inside a list or an object that the plainest component has not: made on the way.
        let (parent, last) = pointer.rsplit_once('/').expect("a pointer");
        let target = if parent.is_empty() {
            Some(&mut component)
        } else {
            component.pointer_mut(parent)
        };
        match target {
            Some(Value::Object(members)) => {
                members.insert(last.to_owned(), written);
            }
            Some(Value::Array(items)) => items[last.parse::<usize>().expect("an index")] = written,
            _ => return None,
        }
        if catalog_id != BASIC {
            component["@catalogId"] = json!(catalog_id);
        }
        let mut surface = forma_a2ui::Surface::new("s", &stage.catalogs).expect("a surface");
        surface
            .component("root", "Card", json!({ "child": "subject" }))
            .expect("a card");
        // Only where the component names a child: a surface holds no component that nothing names.
        if plainest.to_string().contains("\"leaf\"") {
            surface
                .component("leaf", "Text", json!({ "text": "leaf" }))
                .expect("a leaf");
        }
        // A catalog may hold a literal to a form that this text has not. Then only a binding brings it.
        surface.component("subject", name, component).ok()?;
        surface.data("/", data).expect("data");
        Some(
            stage
                .render(&surface)
                .unwrap_or_else(|error| panic!("{name} {pointer}: {error}")),
        )
    };
    let (Some(expected), Some(html)) = (draw(PLAIN), draw(HOSTILE)) else {
        return;
    };
    let about = format!("{name}{pointer}");
    tried.placed += 1;
    let tree = tree_of(&html);
    // The same elements with the same attributes, classes and styles, whatever the text says: it made no element, ended
    // no attribute, and reached no class and no style. An attribute may be gone: an address that is none is left out.
    let (drawn, plainly) = (shape(tree), shape(tree_of(&expected)));
    assert_eq!(drawn.len(), plainly.len(), "{about}");
    for ((tag, attributes), (plain_tag, plain_attributes)) in drawn.iter().zip(&plainly) {
        assert_eq!(tag, plain_tag, "{about}");
        let mut rest = plain_attributes.iter();
        let all_known = attributes
            .iter()
            .all(|attribute| rest.any(|known| known == attribute));
        assert!(
            all_known,
            "{about}: {attributes:?} is more than {plain_attributes:?}"
        );
    }
    assert_eq!(
        tree.matches('<').count(),
        tree_of(&expected).matches('<').count(),
        "{about}"
    );
    assert_eq!(
        tree.matches("<!--").count(),
        tree_of(&expected).matches("<!--").count(),
        "{about}"
    );
    for raw in [
        "<script>alert",
        "<img src=x",
        "</textarea>",
        "</title>",
        "</style>",
        "<!--/f:l0--> &amp;",
    ] {
        assert!(
            !tree.contains(raw) || raw == "</textarea>" && tree_of(&expected).contains(raw),
            "{about}: {raw}"
        );
    }
    // No address of a script in an attribute that is one, and the block holds no `<` at all.
    for tag in tags_of(tree) {
        for attribute in ["src", "href", "poster", "action", "formaction", "srcset"] {
            assert!(
                !tag.get(attribute)
                    .is_some_and(|value| value.contains("javascript:")),
                "{about}: {attribute}"
            );
        }
    }
    assert!(!block_text(&html).contains('<'), "{about}");
    // And where it is drawn, it is there as text, every sign of it.
    if tree.contains(AS_TEXT) {
        tried.seen.insert(about);
    }
}

#[test]
fn a_hostile_string_is_written_as_text() {
    let stage = Stage::new();
    let mut tried = Tried {
        placed: 0,
        seen: BTreeSet::new(),
    };
    let mut components = 0;
    for document in [basic_document(), reports_document()] {
        let catalog_id = document["catalogId"].as_str().expect("an id").to_owned();
        let definitions = &document["$defs"];
        for (name, schema) in document["components"].as_object().expect("components") {
            components += 1;
            let settings = settings(schema);
            let mut plainest = Map::new();
            let mut found = BTreeSet::new();
            for (setting, schema) in &settings {
                plainest.insert(setting.clone(), plain(schema, definitions, "leaf"));
                places(schema, definitions, &format!("/{setting}"), &mut found);
            }
            // What every component may say for a screen reader, and what its rules say.
            plainest.insert("@accessibility".to_owned(), json!({}));
            found.insert(Place {
                pointer: "/@accessibility/label".to_owned(),
                literal: true,
                bound: true,
            });
            found.insert(Place {
                pointer: "/@accessibility/description".to_owned(),
                literal: true,
                bound: true,
            });
            if is_checkable(schema) {
                let fails = json!({ "@call": "not", "args": { "value": true } });
                plainest.insert(
                    "@checks".to_owned(),
                    json!([{ "condition": fails, "message": PLAIN }]),
                );
                found.insert(Place {
                    pointer: "/@checks/0/message".to_owned(),
                    literal: true,
                    bound: false,
                });
            }
            let plainest = Value::Object(plainest);
            assert!(found.len() >= 2, "{name}");
            let before = tried.placed;
            for Place {
                pointer,
                literal,
                bound,
            } in &found
            {
                let nothing = json!({});
                // A field says what its rule says while it is empty.
                let mut plainest = plainest.clone();
                if pointer.starts_with("/@checks") && plainest.get("value").is_some() {
                    plainest["value"] = json!({ "@path": "/nothing" });
                }
                if *literal {
                    try_place(
                        &stage,
                        &catalog_id,
                        name,
                        &plainest,
                        pointer,
                        &|text| (json!(text), nothing.clone()),
                        &mut tried,
                    );
                }
                if *bound {
                    let is_list = !*literal;
                    let data = |text: &str| {
                        if is_list {
                            json!({ "text": text, "list": [text, text] })
                        } else {
                            json!({ "text": text })
                        }
                    };
                    // As it stands in the data, as a list of it, and as what a function makes of it.
                    try_place(
                        &stage,
                        &catalog_id,
                        name,
                        &plainest,
                        pointer,
                        &|text| (json!({ "@path": "/text" }), data(text)),
                        &mut tried,
                    );
                    if is_list {
                        try_place(
                            &stage,
                            &catalog_id,
                            name,
                            &plainest,
                            pointer,
                            &|text| (json!({ "@path": "/list" }), data(text)),
                            &mut tried,
                        );
                    }
                    let made = json!({ "@call": "formatString", "args": { "value": "${/text}" } });
                    try_place(
                        &stage,
                        &catalog_id,
                        name,
                        &plainest,
                        pointer,
                        &|text| (made.clone(), data(text)),
                        &mut tried,
                    );
                }
            }
            // The plainest component is one that the catalog takes, or nothing of it was tried.
            assert!(
                tried.placed >= before + 6,
                "{name}: {} of {} places",
                tried.placed - before,
                found.len()
            );
        }
    }
    // All 18 of the Basic Catalog and the three of the application's.
    assert_eq!(components, 21);
    assert!(tried.placed > 200, "{}", tried.placed);
    // Where a text is shown, it is shown: the good thing is there, and not only the bad thing absent.
    for shown in [
        "Text/text",
        "TextField/label",
        "TextField/value",
        "TextField/placeholder",
        "CheckBox/label",
        "Slider/label",
        "DateTimeInput/label",
        "AudioPlayer/description",
        "ChoicePicker/label",
        "ChoicePicker/options/0/label",
        "ChoicePicker/options/0/value",
        "Tabs/tabs/0/title",
        "Button/@checks/0/message",
        "TextField/@checks/0/message",
        "CheckBox/@checks/0/message",
        "ChoicePicker/@checks/0/message",
        "Slider/@checks/0/message",
        "DateTimeInput/@checks/0/message",
        "Text/@accessibility/label",
        "Card/@accessibility/description",
        "Trend/@accessibility/label",
        "SummaryTable/title",
        "SummaryTable/rows/0/label",
        "PeriodPicker/periods/0/name",
    ] {
        assert!(
            tried.seen.contains(shown),
            "{shown} is not drawn as text. Drawn: {:?}",
            tried.seen
        );
    }
}

#[test]
fn no_string_of_a_message_reaches_a_style_or_a_class() {
    let stage = Stage::new();
    let said = json!({ "label": HOSTILE, "description": HOSTILE, "live": "polite", "hidden": { "@path": "/style" } });
    let html = stage.draw(
        &[
            ("root", "Row", json!({ "children": ["a", "b", "c"], "@accessibility": said })),
            ("a", "Text", json!({ "text": HOSTILE, "weight": 2 })),
            // A weight is a number in the document. One that comes from the data as a text is not written.
            ("b", "Text", json!({ "text": { "@path": "/style" }, "@accessibility": { "label": { "@path": "/style" } } })),
            ("c", "Image", json!({ "url": { "@path": "/style" }, "description": { "@path": "/style" } })),
        ],
        json!({ "style": "2; background: url(https://evil.example/x)\" class=\"a2ui-surface-label" }),
    );
    let tree = tree_of(&html);
    let mut styles = BTreeSet::new();
    let mut classes = BTreeSet::new();
    for tag in tags_of(tree) {
        styles.extend(tag.get("style").map(str::to_owned));
        classes.extend(tag.get("class").map(str::to_owned));
    }
    // The one style is the weight, which is a number, and every class is one that a view wrote.
    assert_eq!(styles.into_iter().collect::<Vec<_>>(), ["flex-grow: 2;"]);
    assert_eq!(
        classes.into_iter().collect::<Vec<_>>(),
        ["a2ui-image", "a2ui-row", "a2ui-text"]
    );
    // The label of the frame stays the only element of its class.
    let labels = tags_of(&html)
        .into_iter()
        .filter(|tag| tag.get("class") == Some("a2ui-surface-label"));
    assert_eq!(labels.count(), 1);
}
