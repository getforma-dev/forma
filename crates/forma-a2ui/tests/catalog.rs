//! What the catalog loader takes, what it refuses and where, and that no document can hurt it.
#![allow(clippy::print_stdout)] // the counts are part of the report

use std::fs;
use std::path::{Path, PathBuf};
use std::time::{Duration, Instant};

use forma_a2ui::types::{ErrorCode, FunctionDefinitionAllowedCallers};
use forma_a2ui::{Catalog, CatalogError};
use serde_json::{json, Value};

fn upstream(path: &str) -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("../../spec/vendor/a2ui/upstream")
        .join(path)
}

fn read(path: &Path) -> Value {
    let text =
        fs::read_to_string(path).unwrap_or_else(|error| panic!("{}: {error}", path.display()));
    serde_json::from_str(&text).unwrap_or_else(|error| panic!("{}: {error}", path.display()))
}

/// A small valid catalog with one of everything the loader reads.
fn sound() -> Value {
    json!({
        "$schema": "https://json-schema.org/draft/2020-12/schema",
        "protocolVersion": "1.0",
        "catalogId": "https://example.com/catalog/v1",
        "title": "Example",
        "metadata": { "extensions": { "com_example_theme": 1 } },
        "components": {
            "Card": {
                "type": "object",
                "allowedParents": ["Surface"],
                "allowedChildren": ["Label"],
                "metadata": { "extensions": { "com_example_note": true } },
                "allOf": [
                    { "$ref": "common_types.json#/$defs/Checkable" },
                    { "type": "object", "properties": {
                        "component": { "const": "Card" },
                        "child": { "$ref": "common_types.json#/$defs/Child", "description": "The content." },
                        "tree": { "$ref": "#/$defs/Tree" }
                    }, "required": ["component", "child"] }
                ]
            },
            "Label": {
                "type": "object",
                "properties": {
                    "component": { "const": "Label" },
                    "text": { "$ref": "https://a2ui.org/specification/v1_0/common_types.json#/$defs/DynamicString" },
                    "tone": { "$ref": "#/$defs/Tone", "default": "calm", "x-example": {} }
                },
                "required": ["component", "text"]
            }
        },
        "functions": {
            "shout": {
                "type": "object",
                "returnType": "string",
                "properties": {
                    "@call": { "const": "shout" },
                    "args": { "type": "object", "properties": { "value": { "type": "string" } } }
                },
                "required": ["@call"]
            }
        },
        "$defs": {
            "anyComponent": {
                "oneOf": [{ "$ref": "#/components/Card" }, { "$ref": "#/components/Label" }],
                "discriminator": { "propertyName": "component" }
            },
            "anyFunction": { "oneOf": [{ "$ref": "#/functions/shout" }] },
            "Tone": { "type": "string", "enum": ["calm", "loud"] },
            // It refers to itself, one level further into the value.
            "Tree": { "type": "object", "properties": {
                "branches": { "type": "array", "items": { "$ref": "#/$defs/Tree" } }
            }, "additionalProperties": false }
        }
    })
}

/// The sound catalog with the value at `path` set, or removed when `value` is `None`.
fn with(path: &str, value: Option<Value>) -> Value {
    let mut document = sound();
    let (parent, name) = path.rsplit_once('/').expect("a path into the document");
    let parent = document
        .pointer_mut(parent)
        .unwrap_or_else(|| panic!("no parent of {path}"));
    match (parent, value) {
        (Value::Object(object), Some(value)) => drop(object.insert(name.to_owned(), value)),
        (Value::Object(object), None) => {
            assert!(object.remove(name).is_some(), "{path} is not there")
        }
        (Value::Array(items), Some(value)) => {
            items[name.parse::<usize>().expect("an index")] = value
        }
        _ => panic!("{path} cannot be set"),
    }
    document
}

fn refusal(document: &Value) -> CatalogError {
    match Catalog::from_json(document) {
        Ok(_) => panic!("accepted: {document}"),
        Err(error) => error,
    }
}

#[test]
fn a_catalog_can_be_shared_between_threads() {
    fn shared<T: Send + Sync + 'static>() {}
    shared::<Catalog>();
}

#[test]
fn a_sound_document_is_read_whole() {
    let catalog = Catalog::from_json(&sound()).expect("a sound catalog");
    assert_eq!(catalog.id(), "https://example.com/catalog/v1");
    let written = |metadata: Option<&_>| serde_json::to_value(metadata).expect("metadata is JSON");
    let theme = json!({ "extensions": { "com_example_theme": 1 } });
    assert_eq!(written(catalog.metadata()), theme);

    let card = &catalog.components()["Card"];
    assert_eq!(
        card.allowed_parents.as_deref(),
        Some(["Surface".to_owned()].as_slice())
    );
    assert_eq!(
        card.allowed_children.as_deref(),
        Some(["Label".to_owned()].as_slice())
    );
    let note = json!({ "extensions": { "com_example_note": true } });
    assert_eq!(written(card.metadata.as_ref()), note);
    let label = &catalog.components()["Label"];
    assert_eq!(
        (&label.allowed_parents, &label.allowed_children),
        (&None, &None)
    );

    let shout = &catalog.functions()["shout"];
    assert_eq!(
        shout.allowed_callers,
        FunctionDefinitionAllowedCallers::RendererOnly
    );
    assert!(!shout.requires_user_activation);
}

#[test]
fn a_broken_rule_is_refused_where_it_stands() {
    let label = "/components/Label/properties";
    let set = |path: &str, value: Value| (path.to_owned(), Some(value));
    let nested =
        |keyword: &str, value: Value| set(&format!("{label}/tone"), json!({ keyword: value }));
    // What is changed, and where the refusal must point.
    let rows = [
        ((("/catalogId").to_owned(), None), "/catalogId"),
        (set("/catalogId", json!(5)), "/catalogId"),
        ((("/protocolVersion").to_owned(), None), "/protocolVersion"),
        (set("/protocolVersion", json!("0.9")), "/protocolVersion"),
        (set("/protocolVersion", json!("1.1")), "/protocolVersion"),
        (set("/theme", json!({})), "/theme"),
        (set("/metadata/owner", json!("me")), "/metadata/owner"),
        (
            set("/metadata/extensions/bad-key", json!(1)),
            "/metadata/extensions/bad-key",
        ),
        // Names.
        (
            set("/components/My-Card", json!({ "type": "object" })),
            "/components/My-Card",
        ),
        (
            set("/components/__proto__", json!({ "type": "object" })),
            "/components/__proto__",
        ),
        (
            set("/functions/@index", json!({ "returnType": "number" })),
            "/functions/@index",
        ),
        (
            set("/$defs/bad-name", json!({ "type": "string" })),
            "/$defs/bad-name",
        ),
        (
            set(&format!("{label}/a-b"), json!({})),
            "/components/Label/properties/a-b",
        ),
        (
            set(&format!("{label}/@custom"), json!({})),
            "/components/Label/properties/@custom",
        ),
        (
            set("/functions/shout/properties/args/properties/1st", json!({})),
            "/functions/shout/properties/args/properties/1st",
        ),
        // The shape of a component and of a function.
        (
            set(&format!("{label}/component"), json!({ "const": "Other" })),
            "/components/Label",
        ),
        (
            set(
                "/components/Card/allOf/1/properties/component",
                json!({ "const": "Other" }),
            ),
            "/components/Card",
        ),
        (
            set("/components/Label/oneOf", json!([{}])),
            "/components/Label/oneOf",
        ),
        (
            set("/components/Card/allowedParents", json!("Surface")),
            "/components/Card/allowedParents",
        ),
        (
            set(
                "/functions/shout/properties/@call",
                json!({ "const": "whisper" }),
            ),
            "/functions/shout",
        ),
        (
            set("/functions/shout/required", json!(["args"])),
            "/functions/shout/required",
        ),
        (
            set("/functions/shout/returnType", json!("text")),
            "/functions/shout/returnType",
        ),
        (
            set(
                "/$defs/Hidden",
                json!({ "allOf": [{ "properties": { "component": { "const": "X" } } }] }),
            ),
            "/$defs/Hidden",
        ),
        // The unions.
        (
            set("/$defs/anyComponent", json!({ "anyOf": [] })),
            "/$defs/anyComponent",
        ),
        (
            set(
                "/$defs/anyComponent/oneOf/1",
                json!({ "$ref": "#/components/Gone" }),
            ),
            "/$defs/anyComponent/oneOf/1",
        ),
        (
            set(
                "/$defs/anyFunction/oneOf/0",
                json!({ "$ref": "#/components/Card" }),
            ),
            "/$defs/anyFunction/oneOf/0",
        ),
        // References.
        (
            nested("$ref", json!("#/$defs/Gone")),
            "/components/Label/properties/tone/$ref",
        ),
        (
            nested("$ref", json!("#/$defs/anyComponent")),
            "/components/Label/properties/tone/$ref",
        ),
        (
            nested("$ref", json!("#/components/Card")),
            "/components/Label/properties/tone/$ref",
        ),
        (
            nested("$ref", json!("other.json#/$defs/Tone")),
            "/components/Label/properties/tone/$ref",
        ),
        (
            nested(
                "$ref",
                json!("https://evil.example/common_types.json#/$defs/Child"),
            ),
            "/components/Label/properties/tone/$ref",
        ),
        (
            nested("$ref", json!("common_types.json#/$defs/Surface")),
            "/components/Label/properties/tone/$ref",
        ),
        (
            nested("$ref", json!("common_types.json#/$defs/Nothing")),
            "/components/Label/properties/tone/$ref",
        ),
        (
            nested("$ref", json!(7)),
            "/components/Label/properties/tone/$ref",
        ),
        // What no value could be held to.
        (
            nested("contains", json!({})),
            "/components/Label/properties/tone/contains",
        ),
        (
            nested("patternProperties", json!({})),
            "/components/Label/properties/tone/patternProperties",
        ),
        (
            nested("allowedParents", json!([])),
            "/components/Label/properties/tone/allowedParents",
        ),
        (
            nested("format", json!("hostname")),
            "/components/Label/properties/tone/format",
        ),
        (
            nested("type", json!("text")),
            "/components/Label/properties/tone/type",
        ),
        (
            nested("type", json!([])),
            "/components/Label/properties/tone/type",
        ),
        (
            nested("enum", json!("calm")),
            "/components/Label/properties/tone/enum",
        ),
        (
            nested("minimum", json!("1")),
            "/components/Label/properties/tone/minimum",
        ),
        (
            nested("minItems", json!(-1)),
            "/components/Label/properties/tone/minItems",
        ),
        (
            nested("required", json!([1])),
            "/components/Label/properties/tone/required",
        ),
        (
            nested("oneOf", json!([])),
            "/components/Label/properties/tone/oneOf",
        ),
        (
            nested("items", json!([{}])),
            "/components/Label/properties/tone/items",
        ),
        (
            nested("not", json!(3)),
            "/components/Label/properties/tone/not",
        ),
        // Under a keyword, not only at the top.
        (
            nested("oneOf", json!([{}, { "items": { "nullable": true } }])),
            "/components/Label/properties/tone/oneOf/1/items/nullable",
        ),
    ];
    for ((path, value), expected) in rows {
        let error = refusal(&with(&path, value.clone()));
        assert_eq!(error.path, expected, "{path} set to {value:?}: {error}");
        assert_eq!(error.code(), ErrorCode::CatalogError);
        assert!(error.to_string().starts_with(expected), "{error}");
    }
}

#[test]
fn a_user_gesture_is_only_for_the_renderer() {
    let path = "/functions/shout/requiresUserActivation";
    let mut document = with(path, Some(json!(true)));
    let catalog = Catalog::from_json(&document).expect("the renderer alone may call it");
    assert!(catalog.functions()["shout"].requires_user_activation);
    for callers in ["agentOnly", "rendererOrAgent"] {
        document["functions"]["shout"]["allowedCallers"] = json!(callers);
        assert_eq!(refusal(&document).path, path);
    }
}

#[test]
fn a_union_decides_what_the_catalog_holds() {
    let only_label = json!({ "oneOf": [{ "$ref": "#/components/Label" }] });
    let catalog = Catalog::from_json(&with("/$defs/anyComponent", Some(only_label)))
        .expect("a sound catalog");
    assert_eq!(catalog.components().keys().collect::<Vec<_>>(), ["Label"]);
    for nothing in [json!({ "not": {} }), json!(false), json!({ "oneOf": [] })] {
        let catalog = Catalog::from_json(&with("/$defs/anyFunction", Some(nothing)))
            .expect("a sound catalog");
        assert_eq!(
            (catalog.functions().len(), catalog.components().len()),
            (0, 2)
        );
    }
    let catalog = Catalog::from_json(&with("/$defs/anyComponent", None)).expect("a sound catalog");
    assert_eq!(
        catalog.components().keys().collect::<Vec<_>>(),
        ["Card", "Label"]
    );
}

#[test]
fn a_document_made_to_hurt_is_refused_and_soon() {
    let start = Instant::now();
    let tone = |schema| with("/$defs/Tone", Some(schema));
    let refused = |document: &Value, path: &str, says: &str| {
        let error = refusal(document);
        assert!(
            error.path.starts_with(path) && error.message.contains(says),
            "{error}"
        );
    };

    // A schema that applies itself to the same value never ends. One level further in, it does.
    refused(
        &tone(json!({ "$ref": "#/$defs/Tone" })),
        "/",
        "refers to itself",
    );
    refused(
        &tone(json!({ "anyOf": [{}, { "not": { "$ref": "#/$defs/Tone" } }] })),
        "/",
        "refers to itself",
    );
    let mut two = tone(json!({ "$ref": "#/$defs/Other" }));
    two["$defs"]["Other"] = json!({ "if": { "$ref": "#/$defs/Tone" } });
    refused(&two, "/", "refers to itself");

    let mut deep = json!({});
    for _ in 0..200 {
        deep = json!({ "items": deep });
    }
    refused(&tone(deep), "/$defs/Tone/items", "nested deeper than 64");
    let wide: Vec<Value> = vec![json!({}); 10_001];
    refused(
        &tone(json!({ "anyOf": wide })),
        "/$defs/Tone/anyOf/",
        "past the 10000 schemas",
    );
    let chain = (0..40).map(|at| {
        (
            format!("C{at}"),
            json!({ "$ref": format!("#/$defs/C{}", at + 1) }),
        )
    });
    let mut long = sound();
    long["$defs"]
        .as_object_mut()
        .expect("definitions")
        .extend(chain);
    long["$defs"]["C40"] = json!({});
    refused(&long, "/$defs/C", "too many schemas");

    for pattern in [
        "(?=a)a",
        r"(a)\1",
        "(?!Surface$)",
        "(",
        "((a{1000}){1000}){1000}",
        r"^\p{L}$",
    ] {
        refused(
            &tone(json!({ "pattern": pattern })),
            "/$defs/Tone/pattern",
            "not a pattern",
        );
    }
    assert!(
        start.elapsed() < Duration::from_secs(5),
        "{:?}",
        start.elapsed()
    );
}

#[test]
fn each_cap_of_a_document_holds_on_both_sides() {
    let loads = |definitions: Value| {
        let document = json!({ "protocolVersion": "1.0", "catalogId": "own", "components": {}, "$defs": definitions });
        Catalog::from_json(&document).map(drop)
    };
    let refused = |definitions: Value, says: &str| match loads(definitions) {
        Ok(()) => panic!("taken, and not refused with: {says}"),
        Err(error) => assert!(error.message.contains(says), "{error}"),
    };

    // `/$defs/Deep` is at level 2.
    let deep = |levels: usize| json!({ "Deep": (2..levels).fold(json!({}), |inner, _| json!({ "items": inner })) });
    assert_eq!(loads(deep(64)), Ok(()));
    refused(deep(65), "nested deeper than 64");

    let wide = |schemas: usize| json!({ "Wide": { "anyOf": vec![json!({}); schemas - 1] } });
    assert_eq!(loads(wide(10_000)), Ok(()));
    refused(wide(10_001), "past the 10000 schemas");

    // The head of the chain is compiled first, or its tail.
    let chain = |schemas: usize, head_first: bool| {
        let name = |at: usize| format!("C{:02}", if head_first { at } else { schemas - at });
        let link = |at: usize| match at + 1 {
            next if next < schemas => json!({ "$ref": format!("#/$defs/{}", name(next)) }),
            _ => json!({}),
        };
        (0..schemas).map(|at| (name(at), link(at))).collect()
    };
    for head_first in [true, false] {
        assert_eq!(loads(Value::Object(chain(16, head_first))), Ok(()));
        refused(Value::Object(chain(17, head_first)), "too many schemas");
    }

    // How much a pattern takes is the engine's count: about 244 and 256.3 KiB where a pointer has 64 bits,
    // and about half of that where it has 32.
    let pattern = |count: usize| json!({ "Many": { "pattern": format!("a{{{count}}}") } });
    assert_eq!(loads(pattern(7_800)), Ok(()));
    refused(pattern(20_000), "a size limit");
    if cfg!(target_pointer_width = "64") {
        refused(pattern(8_200), "a size limit");
    }
    let patterns =
        |count: usize| json!({ "Many": { "anyOf": vec![json!({ "pattern": "a" }); count] } });
    assert_eq!(loads(patterns(1_024)), Ok(()));
    refused(patterns(1_025), "4194304 bytes for the patterns");

    // The path of the definition is seven bytes longer than its name.
    let long = |bytes: usize| json!({ "a".repeat(bytes - 7): {} });
    assert_eq!(loads(long(1_024)), Ok(()));
    refused(long(1_025), "path is longer than 1024 bytes");
}

#[test]
fn a_pattern_loads_only_if_a_page_can_read_it_too() {
    let load = |pattern: &str| {
        Catalog::from_json(&with("/$defs/Tone", Some(json!({ "pattern": pattern }))))
    };
    for pattern in [
        r"^[\w.+-]+@[a-z\d-]+(?:\.[a-z]{2,})+?$",
        r"(?<year>\d{4})\/(?<month>\d{1,2})|[^-\]a-z]*",
        r"\u{1F600}+\x41\u0042\t",
    ] {
        assert!(load(pattern).is_ok(), "{pattern}");
    }
    // The engine reads all of these. `RegExp` with the `u` flag refuses them, or, for a first `]` and
    // two first dashes, reads something else.
    for pattern in [
        "(?i)a",
        "(?i:a)",
        "(?s).",
        "(?P<n>a)",
        "(?<a.b>a)",
        r"\Aa",
        r"a\z",
        r"\a",
        r"\<a",
        r"\b{start}a",
        r"a\-b",
        r"\x{41}",
        r"\U00000041",
        "a++",
        "a**",
        "a{2}{3}",
        "^*",
        r"\b+",
        "a{ 2 }",
        "[[:alpha:]]",
        "[]a]",
        "[^]a]",
        "[--a]",
        "a]",
        "a}",
    ] {
        match load(pattern) {
            Ok(_) => panic!("{pattern} is taken"),
            Err(error) => assert!(error.message.contains("not a pattern"), "{error}"),
        }
    }
    // Not closed, and not closed for it.
    for pattern in ["a{2", r"\u{41", "(?<n", "[a", r"a\"] {
        assert!(load(pattern).is_err(), "{pattern}");
    }
}

#[test]
fn no_document_makes_the_loader_panic() {
    fn places(value: &Value, path: &str, found: &mut Vec<String>) {
        found.push(path.to_owned());
        match value {
            Value::Object(object) => {
                for (name, child) in object {
                    let name = name.replace('~', "~0").replace('/', "~1");
                    places(child, &format!("{path}/{name}"), found);
                }
            }
            Value::Array(items) => {
                for (index, child) in items.iter().enumerate() {
                    places(child, &format!("{path}/{index}"), found);
                }
            }
            _ => {}
        }
    }
    let mut found = Vec::new();
    places(&sound(), "", &mut found);
    let odd = [
        json!(null),
        json!(true),
        json!(-1.5),
        json!(1e300),
        json!(""),
        json!("\u{0}é"),
        json!([]),
        json!([[]]),
        json!({}),
        json!({ "": {} }),
        json!({ "$ref": "" }),
        json!({ "const": null }),
    ];
    let (mut refused, mut taken) = (0, 0);
    for path in &found {
        for value in &odd {
            let mut document = sound();
            *document.pointer_mut(path).expect("a place in the document") = value.clone();
            match Catalog::from_json(&document) {
                Ok(catalog) => {
                    taken += 1;
                    // And what it takes can be used.
                    let _ = catalog
                        .check_component(&json!({ "id": "a", "component": "Card", "child": "b" }));
                }
                Err(_) => refused += 1,
            }
        }
    }
    println!("{refused} odd documents refused, {taken} taken");
    assert!(
        refused > 500 && taken > 50,
        "{refused} refused, {taken} taken"
    );
}

#[test]
fn every_sound_catalog_of_the_vendored_suites_loads() {
    let folder = upstream("conformance/test_data/catalogs");
    let mut loaded = Vec::new();
    let mut refused = Vec::new();
    for entry in fs::read_dir(&folder).expect("the vendored catalogs") {
        let path = entry.expect("a readable entry").path();
        let name = path
            .file_name()
            .expect("a file")
            .to_string_lossy()
            .into_owned();
        if !name.ends_with("_v1_0.json") {
            continue;
        }
        match Catalog::from_json(&read(&path)) {
            Ok(_) => loaded.push(name),
            Err(error) => refused.push(format!("{name}: {}", error.path)),
        }
    }
    println!("{} catalogs load", loaded.len());
    refused.sort();
    let expected = [
        // Upstream's own bad example.
        "component_metadata_invalid_key_catalog_v1_0.json: /components/Card/metadata/extensions/com.example.policy",
        // Its functions have no return type, which the standard requires. Only a declined suite reads it.
        "derive_source_catalog_v1_0.json: /functions/lower/returnType",
    ];
    assert_eq!(refused, expected);
    assert!(loaded.len() >= 15, "{loaded:?}");
}
