//! One message, one component and one call, held to the protocol and to their catalogs.
#![allow(clippy::print_stdout)] // the counts are part of the report

use std::collections::BTreeMap;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::time::{Duration, Instant};

use forma_a2ui::types::ErrorCode;
use forma_a2ui::{
    check_call, check_component, check_message, nested_calls, read_older_keys, references, Catalog,
    Problem, Scope,
};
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

fn load(document: &Value) -> Arc<Catalog> {
    Arc::new(Catalog::from_json(document).unwrap_or_else(|error| panic!("{error}")))
}

fn basic() -> Arc<Catalog> {
    load(&read(&upstream("catalogs/basic/v1/catalog.json")))
}

/// A catalog `own` whose one component `Box` has the property `value` with this schema.
fn one_box(schema: &Value) -> Arc<Catalog> {
    load(&json!({
        "protocolVersion": "1.0",
        "catalogId": "own",
        "components": { "Box": {
            "type": "object",
            "properties": { "component": { "const": "Box" }, "value": schema }
        } }
    }))
}

fn boxed(value: &Value) -> Value {
    json!({ "id": "root", "component": "Box", "value": value })
}

/// `code path`, for each problem.
fn seen(problems: &[Problem]) -> Vec<String> {
    let written = problems.iter().map(|problem| {
        let code = serde_json::to_value(&problem.code).expect("a code is a string");
        format!("{} {}", code.as_str().unwrap_or_default(), problem.path)
    });
    written.collect()
}

fn update(components: &Value) -> Value {
    json!({ "version": "1.0", "updateComponents": { "surfaceId": "main", "components": components } })
}

#[test]
fn every_published_example_is_accepted() {
    let catalogs = [basic()];
    let scope = Scope::new(&catalogs, Some(catalogs[0].id()));
    let (mut messages, mut components) = (0, 0);
    for entry in fs::read_dir(upstream("catalogs/basic/v1/examples")).expect("the examples") {
        let path = entry.expect("a readable entry").path();
        for message in read(&path)["messages"].as_array().expect("messages") {
            assert_eq!(check_message(message, &scope), [], "{}", path.display());
            messages += 1;
            for kind in ["createSurface", "updateComponents"] {
                components += message[kind]["components"].as_array().map_or(0, Vec::len);
            }
        }
    }
    println!("{messages} messages with {components} components are accepted");
    assert!(
        messages > 80 && components > 500,
        "{messages} messages, {components} components"
    );
}

#[test]
fn a_problem_says_what_where_and_in_which_component() {
    let catalogs = [basic()];
    let scope = Scope::new(&catalogs, Some(catalogs[0].id()));
    let message = update(&json!([
        { "id": "root", "component": "Column", "children": ["title", "go"] },
        { "id": "title", "component": "Text", "text": "Fine", "variant": "h1" },
        { "id": "go", "component": "Button", "child": "title", "action": { "event": { "name": "go" } }, "@checks": [
            { "condition": { "@call": "length", "args": { "value": "SECRET-VALUE", "min": -1 } } }
        ] },
        { "component": "Text", "text": 5 }
    ]));
    let problems = check_message(&message, &scope);
    let found: Vec<_> = problems
        .iter()
        .map(|p| (p.path.as_str(), p.component_id.as_deref()))
        .collect();
    assert_eq!(
        found,
        [
            ("/components/3/id", None),
            ("/components/1/variant", Some("title")),
            ("/components/2/@checks/0/condition/args/min", Some("go")),
            ("/components/3/text", None),
        ]
    );
    for problem in &problems {
        assert_eq!(
            (&problem.code, problem.surface_id.as_str()),
            (&ErrorCode::ValidationFailed, "main")
        );
        assert!(problem.message.starts_with(&problem.path), "{problem}");
        assert!(!problem.message.contains("SECRET-VALUE"), "{problem}");
    }
}

#[test]
fn the_message_around_the_components_is_checked_too() {
    let catalogs = [basic()];
    let scope = Scope::new(&catalogs, Some(catalogs[0].id()));
    let data = |path: &str, value: Value| json!({ "version": "1.0", "updateDataModel": { "surfaceId": "s", "path": path, "value": value } });
    let rows = [
        (json!(null), vec!["VALIDATION_FAILED "]),
        (json!({ "version": "1.0" }), vec!["VALIDATION_FAILED "]),
        (
            json!({ "deleteSurface": { "surfaceId": "s" } }),
            vec!["VALIDATION_FAILED /version"],
        ),
        (
            json!({ "version": "1.0", "deleteSurface": {} }),
            vec!["VALIDATION_FAILED /surfaceId"],
        ),
        (
            json!({ "version": "1.0", "deleteSurface": { "surfaceId": "constructor" } }),
            vec!["VALIDATION_FAILED /surfaceId"],
        ),
        (
            json!({ "version": "1.0", "createSurface": { "surfaceId": "s", "catalogId": "gone" } }),
            vec!["CATALOG_NOT_FOUND /catalogId"],
        ),
        (
            json!({ "version": "1.0", "createSurface": { "surfaceId": "s", "dataModel": { "a": [{ "__proto__": 1 }] } } }),
            vec!["DATA_ERROR /dataModel/a/0/__proto__"],
        ),
        (data("/a/b", json!({ "c": null })), vec![]),
        (data("/", json!(1)), vec![]),
        (data("a", json!(1)), vec!["VALIDATION_FAILED /path"]),
        (data("/a/~2", json!(1)), vec!["VALIDATION_FAILED /path"]),
        (data("/prototype/x", json!(1)), vec!["DATA_ERROR /path"]),
        (
            data("/a", json!({ "constructor": 1 })),
            vec!["DATA_ERROR /value/constructor"],
        ),
        (
            update(&json!([{ "id": "__proto__", "component": "Text", "text": "x" }])),
            vec!["VALIDATION_FAILED /components/0/id"],
        ),
    ];
    for (message, expected) in rows {
        assert_eq!(
            seen(&check_message(&message, &scope)),
            expected,
            "{message}"
        );
    }
}

/// The generated table stops after ten thousand issues. A list that was cut is never read as a clean one, and the
/// answer stays small.
#[test]
fn a_message_with_ten_thousand_faults_is_refused_in_few_words() {
    let catalogs = [basic()];
    let scope = Scope::new(&catalogs, Some(catalogs[0].id()));
    let mut body = serde_json::Map::new();
    body.insert("surfaceId".to_owned(), json!("s"));
    let clean = json!({ "version": "1.0", "deleteSurface": body });
    assert_eq!(seen(&check_message(&clean, &scope)), Vec::<String>::new());
    for n in 0..20_000 {
        body.insert(format!("x{n}"), json!(1));
    }
    let problems = check_message(&json!({ "version": "1.0", "deleteSurface": body }), &scope);
    assert!((1..=1_000).contains(&problems.len()), "{}", problems.len());
}

#[test]
fn a_message_may_nest_50_levels_and_no_more() {
    let catalogs = [basic(), one_box(&json!({}))];
    let nested = |levels: usize| (1..levels).fold(json!([]), |inner, _| json!([inner]));
    let calls = |count: usize| {
        (0..count).fold(
            json!("x"),
            |inner, _| json!({ "@call": "formatString", "args": { "value": inner } }),
        )
    };
    let data = |levels| json!({ "version": "1.0", "updateDataModel": { "surfaceId": "s", "value": nested(levels) } });
    let text =
        |count| update(&json!([{ "id": "root", "component": "Text", "text": calls(count) }]));
    let scope = Scope::new(&catalogs, Some(catalogs[0].id()));

    // `value` is at level 2, and so its 49th list is at level 50.
    assert_eq!(check_message(&data(49), &scope), []);
    let problems = check_message(&data(50), &scope);
    assert_eq!(problems.len(), 1);
    assert_eq!(
        (&problems[0].code, problems[0].surface_id.as_str()),
        (&ErrorCode::RecursionLimitExceeded, "s")
    );
    assert_eq!(problems[0].path, format!("/value{}", "/0".repeat(49)));

    // Six calls are more than the five that some readers stop at. 23 is what upstream's suite allows.
    assert_eq!(check_message(&text(6), &scope), []);
    assert_eq!(check_message(&text(23), &scope), []);
    let problems = check_message(&text(24), &scope);
    assert_eq!(problems[0].code, ErrorCode::RecursionLimitExceeded);
    assert_eq!(problems[0].component_id.as_deref(), Some("root"));

    // By themselves, a component and a call are counted from their own root.
    let deep = check_component(&boxed(&nested(51)), &Scope::new(&catalogs, Some("own")));
    assert_eq!(deep[0].code, ErrorCode::RecursionLimitExceeded);
    assert_eq!(
        check_call(&calls(26), &scope)[0].code,
        ErrorCode::RecursionLimitExceeded
    );
}

/// Values a schema takes and values it refuses. The path is where the refusal points, from `/value`.
type Row = (Value, Vec<Value>, Vec<(Value, &'static str)>);

fn hold(rows: Vec<Row>) {
    for (schema, good, bad) in rows {
        let catalog = one_box(&schema);
        for value in good {
            assert_eq!(
                catalog.check_component(&boxed(&value)),
                [],
                "{schema} takes {value}"
            );
        }
        for (value, path) in bad {
            let expected = [format!("VALIDATION_FAILED /value{path}")];
            assert_eq!(
                seen(&catalog.check_component(&boxed(&value))),
                expected,
                "{schema} refuses {value}"
            );
        }
    }
}

#[test]
fn each_keyword_takes_and_refuses() {
    hold(vec![
        (
            json!({ "type": "integer" }),
            vec![json!(1), json!(-2.0)],
            vec![(json!(1.5), ""), (json!("1"), "")],
        ),
        (
            json!({ "type": ["string", "null"] }),
            vec![json!("a"), json!(null)],
            vec![(json!(1), "")],
        ),
        (
            json!({ "const": 1 }),
            vec![json!(1), json!(1.0)],
            vec![(json!(2), ""), (json!("1"), "")],
        ),
        (
            json!({ "enum": ["a", { "b": [1] }] }),
            vec![json!("a"), json!({ "b": [1.0] })],
            vec![(json!({ "b": [] }), "")],
        ),
        (
            json!({ "enum": ["a", "b"], "const": "b" }),
            vec![json!("b")],
            vec![(json!("a"), "")],
        ),
        (
            json!({ "minimum": 1, "maximum": 2 }),
            vec![json!(1), json!(2), json!("x")],
            vec![(json!(0.9), ""), (json!(2.1), "")],
        ),
        (
            json!({ "exclusiveMinimum": 1, "exclusiveMaximum": 2 }),
            vec![json!(1.5)],
            vec![(json!(1), ""), (json!(2), "")],
        ),
        // Characters are counted, not bytes.
        (
            json!({ "minLength": 2, "maxLength": 3 }),
            vec![json!("éé"), json!("😀😀😀")],
            vec![(json!("é"), ""), (json!("abcd"), "")],
        ),
        (
            json!({ "pattern": r"^#\d+$" }),
            vec![json!("#12")],
            vec![(json!("#1a"), ""), (json!("#٣"), ""), (json!("#1\n"), "")],
        ),
        // Every line end of ECMA-262, not only the first.
        (
            json!({ "pattern": "^.$" }),
            vec![json!("a"), json!("😀"), json!("\u{85}")],
            vec![
                (json!("\n"), ""),
                (json!("\r"), ""),
                (json!("\u{2028}"), ""),
                (json!("\u{2029}"), ""),
            ],
        ),
        (
            json!({ "format": "uri" }),
            vec![json!("https://a.example/b")],
            vec![(json!("not a uri"), "")],
        ),
        (
            json!({ "items": { "type": "string" }, "minItems": 1, "maxItems": 2 }),
            vec![json!(["a"]), json!(["a", "b"]), json!({})],
            vec![
                (json!([]), ""),
                (json!(["a", "b", "c"]), ""),
                (json!(["a", 2]), "/1"),
            ],
        ),
        (
            json!({ "properties": { "a": { "type": "string" } }, "required": ["a"], "additionalProperties": false }),
            vec![json!({ "a": "x" })],
            vec![
                (json!({}), "/a"),
                (json!({ "a": 1 }), "/a"),
                (json!({ "a": "x", "b/c": 1 }), "/b~1c"),
            ],
        ),
        (
            json!({ "additionalProperties": { "type": "number" } }),
            vec![json!({ "x": 1 })],
            vec![(json!({ "x": "1" }), "/x")],
        ),
        (
            json!({ "not": { "type": "null" } }),
            vec![json!(1)],
            vec![(json!(null), "")],
        ),
        (
            json!({ "if": { "type": "string" }, "then": { "minLength": 1 }, "else": { "type": "number" } }),
            vec![json!("a"), json!(1)],
            vec![(json!(""), ""), (json!(true), "")],
        ),
        (json!(false), vec![], vec![(json!(1), "")]),
        // What any part describes is known, but only where that part holds.
        (
            json!({
                "allOf": [{ "properties": { "a": {} } }],
                "anyOf": [{ "properties": { "b": { "type": "string" } }, "required": ["b"] }, { "required": ["a"] }],
                "unevaluatedProperties": false
            }),
            vec![json!({ "a": 1 }), json!({ "a": 1, "b": "x" })],
            vec![
                (json!({ "a": 1, "c": 1 }), "/c"),
                (json!({ "a": 1, "b": 2 }), "/b"),
            ],
        ),
        // What the test of a condition describes is known when it passes.
        (
            json!({ "if": { "properties": { "a": { "const": 1 } }, "required": ["a"] }, "unevaluatedProperties": false }),
            vec![json!({ "a": 1 }), json!({})],
            vec![(json!({ "a": 2 }), "/a")],
        ),
        (
            json!({ "allOf": [{ "additionalProperties": { "type": "number" } }], "unevaluatedProperties": false }),
            vec![json!({ "a": 1 })],
            vec![(json!({ "a": "1" }), "/a")],
        ),
        // The envelope is for the component, not for the objects in it.
        (
            json!({ "additionalProperties": false }),
            vec![json!({})],
            vec![
                (json!({ "id": "a" }), "/id"),
                (json!({ "component": "Box" }), "/component"),
            ],
        ),
        (
            json!({ "unevaluatedProperties": false }),
            vec![json!({})],
            vec![(json!({ "id": "a" }), "/id")],
        ),
        (
            json!({ "oneOf": [{ "type": "number" }, { "minimum": 5 }] }),
            vec![json!(1), json!("x")],
            vec![(json!(7), "")],
        ),
    ]);
}

#[test]
fn a_union_points_at_the_member_the_value_was_meant_for() {
    hold(vec![(
        json!({ "oneOf": [
            { "type": "string", "enum": ["add"] },
            { "type": "object", "properties": { "svg": { "$ref": "common_types.json#/$defs/DynamicString" } },
              "required": ["svg"], "additionalProperties": false },
            { "type": "object", "properties": { "kind": { "const": "row" }, "size": { "type": "number" } },
              "required": ["kind"], "additionalProperties": false },
            { "type": "object", "properties": { "kind": { "const": "column" }, "size": { "type": "string" } },
              "required": ["kind"], "additionalProperties": false },
            { "$ref": "common_types.json#/$defs/DataBinding" }
        ] }),
        vec![
            json!("add"),
            json!({ "svg": "M0" }),
            json!({ "kind": "row", "size": 1 }),
            json!({ "@path": "/icon" }),
        ],
        vec![
            (json!("remove"), ""),
            (json!(5), ""),
            (json!({ "svg": 5 }), "/svg"),
            (json!({ "kind": "row", "size": "1" }), "/size"),
            (json!({ "kind": "column", "size": 1 }), "/size"),
            (json!({ "@path": 5 }), "/@path"),
            (json!({ "other": 1 }), ""),
            (json!({ "svg": "M0", "@path": "/icon" }), ""),
        ],
    )]);
    let catalog = one_box(
        &json!({ "oneOf": [{ "type": "string" }, { "$ref": "common_types.json#/$defs/DataBinding" }] }),
    );
    let problems = catalog.check_component(&boxed(&json!(5)));
    assert_eq!(problems[0].message, "/value must be string or object");
}

#[test]
fn a_component_is_closed_around_what_its_catalog_describes() {
    let mut document = json!({
        "protocolVersion": "1.0", "catalogId": "own",
        "components": {
            "Plain": { "type": "object", "properties": { "label": { "type": "string" } } },
            // Its own closing must not refuse the envelope, which it never mentions.
            "Closed": { "type": "object", "properties": { "label": { "type": "string" } }, "additionalProperties": false },
            "Input": { "type": "object", "allOf": [
                { "$ref": "common_types.json#/$defs/Checkable" },
                { "properties": { "label": { "type": "string" } } }
            ], "unevaluatedProperties": false }
        }
    });
    document["components"]["Closed"]["description"] = json!("Closed.");
    document["components"]["Plain"]["properties"]["inner"] =
        json!({ "additionalProperties": false });
    let catalog = load(&document);
    let inner = json!({ "id": "a", "component": "Plain", "inner": { "@metadata": {} } });
    assert_eq!(
        seen(&catalog.check_component(&inner)),
        ["INVALID_RESERVED_KEY /inner/@metadata"]
    );
    let envelope = |name: &str| {
        json!({ "id": "a", "component": name, "label": "x", "@catalogId": "own",
                "@accessibility": { "label": "y" }, "@metadata": { "extensions": { "x": 1 } } })
    };
    for name in ["Plain", "Closed", "Input"] {
        assert_eq!(catalog.check_component(&envelope(name)), [], "{name}");
        let mut extra = envelope(name);
        extra["extra"] = json!(1);
        assert_eq!(
            seen(&catalog.check_component(&extra)),
            ["VALIDATION_FAILED /extra"],
            "{name}"
        );
        // Checks belong only to a component that takes them.
        let mut checked = envelope(name);
        checked["@checks"] = json!([]);
        let expected: &[&str] = if name == "Input" {
            &[]
        } else {
            &["INVALID_RESERVED_KEY /@checks"]
        };
        assert_eq!(seen(&catalog.check_component(&checked)), expected, "{name}");
    }
}

fn two_catalogs() -> [Arc<Catalog>; 2] {
    let call = |name: &str, callers: &str, args: Value| {
        json!({ "type": "object", "returnType": "string", "allowedCallers": callers,
                "properties": { "@call": { "const": name }, "args": args }, "required": ["@call"] })
    };
    let words = json!({ "type": "object", "properties": { "phrase": { "$ref": "common_types.json#/$defs/DynamicString" } },
                        "required": ["phrase"], "additionalProperties": false });
    let any = json!({ "type": "object" });
    let text = json!({ "type": "object", "properties": { "text": {} } });
    let document = |id: &str, functions: Value| json!({ "protocolVersion": "1.0", "catalogId": id, "components": { "Label": text }, "functions": functions });
    [
        load(&document(
            "one",
            json!({
                "shout": call("shout", "rendererOnly", words.clone()),
                "wrap": call("wrap", "rendererOrAgent", any.clone()),
                "secret": call("secret", "agentOnly", any),
            }),
        )),
        load(&document(
            "two",
            json!({
                "whisper": call("whisper", "rendererOnly", words),
                "loose": { "returnType": "any" },
            }),
        )),
    ]
}

#[test]
fn each_call_is_held_to_the_catalog_it_resolves_to() {
    let catalogs = two_catalogs();
    let label =
        |text: Value| json!({ "id": "a", "component": "Label", "@catalogId": "two", "text": text });
    let shout = |phrase: Value| json!({ "@call": "shout", "args": { "phrase": phrase } });
    let rows = [
        // A call that names no catalog runs in the surface default, whatever catalog its component is from.
        (shout(json!("a")), vec![]),
        (
            json!({ "@call": "whisper", "args": { "phrase": "a" } }),
            vec!["VALIDATION_FAILED /text"],
        ),
        (
            json!({ "@call": "whisper", "catalogId": "two", "args": { "phrase": "a" } }),
            vec![],
        ),
        (
            json!({ "@call": "whisper", "catalogId": "", "args": {} }),
            vec!["CATALOG_NOT_FOUND /text/catalogId"],
        ),
        (
            json!({ "@call": "whisper", "catalogId": 2 }),
            vec!["VALIDATION_FAILED /text/catalogId"],
        ),
        (shout(json!(5)), vec!["VALIDATION_FAILED /text/args/phrase"]),
        (json!({ "@call": "shout" }), vec![]),
        (
            json!({ "@call": "shout", "args": {} }),
            vec!["VALIDATION_FAILED /text/args/phrase"],
        ),
        (
            json!({ "@call": "shout", "args": { "phrase": "a", "x-y": 1 } }),
            vec!["VALIDATION_FAILED /text/args/x-y"],
        ),
        (
            json!({ "@call": "secret" }),
            vec!["VALIDATION_FAILED /text"],
        ),
        // Deep inside: in an argument, in a list, in the arguments of a system function.
        (
            json!({ "@call": "wrap", "args": { "x": [{ "y": shout(json!(5)) }] } }),
            vec!["VALIDATION_FAILED /text/args/x/0/y/args/phrase"],
        ),
        (
            json!([1, { "@call": "secret" }]),
            vec!["VALIDATION_FAILED /text/1"],
        ),
        (
            json!({ "@call": "@index", "args": { "offset": { "@call": "gone" } } }),
            vec!["VALIDATION_FAILED /text/args/offset"],
        ),
        (
            json!({ "@call": "@index", "catalogId": "one" }),
            vec!["VALIDATION_FAILED /text/catalogId"],
        ),
        (
            json!({ "@call": "@foo" }),
            vec!["VALIDATION_FAILED /text/@call"],
        ),
        (
            json!({ "@call": "a-b" }),
            vec!["VALIDATION_FAILED /text/@call"],
        ),
        (
            json!({ "@call": "shout", "args": { "phrase": "a" }, "extra": 1 }),
            vec!["VALIDATION_FAILED /text/extra"],
        ),
        // The catalog does not describe this call, so nothing can be said of its arguments.
        (
            json!({ "@call": "loose", "catalogId": "two", "args": { "anything": 1 } }),
            vec![],
        ),
        // Bindings.
        (json!({ "@path": "items/0/name" }), vec![]),
        (
            json!({ "@path": "/a/~2" }),
            vec!["VALIDATION_FAILED /text/@path"],
        ),
        (
            json!({ "@path": "/__proto__/a" }),
            vec!["DATA_ERROR /text/@path"],
        ),
    ];
    let scope = Scope::new(&catalogs, Some("one"));
    for (text, expected) in rows {
        assert_eq!(
            seen(&check_component(&label(text.clone()), &scope)),
            expected,
            "{text}"
        );
        if text.get("@call").is_some() {
            let expected: Vec<String> = expected
                .iter()
                .map(|line| line.replacen("/text", "", 1))
                .collect();
            assert_eq!(
                seen(&check_call(&text, &scope)),
                expected,
                "{text} by itself"
            );
        }
    }
    assert_eq!(
        seen(&check_call(&json!({ "call": "shout" }), &scope)),
        ["VALIDATION_FAILED /@call"]
    );
}

#[test]
fn nothing_falls_back_to_a_catalog_nobody_named() {
    let catalogs = &two_catalogs()[..1];
    let scope = Scope::new(catalogs, None);
    let label = |more: Value| {
        let mut label = json!({ "id": "a", "component": "Label" });
        label
            .as_object_mut()
            .expect("an object")
            .extend(more.as_object().cloned().unwrap_or_default());
        label
    };
    let rows = [
        (label(json!({})), vec!["CATALOG_NOT_FOUND /components/0"]),
        (label(json!({ "@catalogId": "one" })), vec![]),
        (
            label(json!({ "@catalogId": "gone" })),
            vec!["CATALOG_NOT_FOUND /components/0/@catalogId"],
        ),
        // Not a name, so the component is held to no catalog, and not to the default.
        (
            label(json!({ "@catalogId": 5, "unknown": 1 })),
            vec!["VALIDATION_FAILED /components/0/@catalogId"],
        ),
        (
            label(json!({ "@catalogId": "one", "text": { "@call": "wrap" } })),
            vec!["CATALOG_NOT_FOUND /components/0/text"],
        ),
        (
            label(json!({ "@catalogId": "one", "text": { "@call": "@index" } })),
            vec![],
        ),
    ];
    for (component, expected) in rows {
        assert_eq!(
            seen(&check_message(&update(&json!([component])), &scope)),
            expected,
            "{component}"
        );
    }
    // A new surface says itself what its default is.
    let create = |more: Value| {
        let mut body = json!({ "surfaceId": "s", "components": [label(json!({}))] });
        body.as_object_mut()
            .expect("an object")
            .extend(more.as_object().cloned().unwrap_or_default());
        json!({ "version": "1.0", "createSurface": body })
    };
    assert_eq!(
        check_message(&create(json!({ "catalogId": "one" })), &scope),
        []
    );
    assert_eq!(
        seen(&check_message(&create(json!({})), &scope)),
        ["CATALOG_NOT_FOUND /components/0"]
    );
}

#[test]
fn references_are_found_by_type_and_calls_by_shape() {
    let catalogs = [load(&json!({
        "protocolVersion": "1.0", "catalogId": "own",
        "components": { "Frame": { "type": "object", "properties": {
            "id": { "$ref": "common_types.json#/$defs/ComponentId" },
            "title": { "type": "string" },
            "body": { "$ref": "common_types.json#/$defs/Child" },
            "slots": { "type": "array", "items": { "$ref": "common_types.json#/$defs/ComponentId" } },
            "rows": { "$ref": "common_types.json#/$defs/ChildList" },
            "kind": { "if": { "properties": { "child": { "$ref": "common_types.json#/$defs/Child" }, "is": { "const": 1 } } } },
            "tabs": { "type": "array", "items": { "oneOf": [
                { "type": "object", "properties": { "child": { "$ref": "common_types.json#/$defs/Child" }, "n": { "type": "number" } }, "required": ["n"] },
                { "type": "object", "properties": { "child": { "$ref": "common_types.json#/$defs/Child" }, "s": { "type": "string" } }, "required": ["s"] }
            ] } }
        } } }
    }))];
    let scope = Scope::new(&catalogs, Some("own"));
    let component = json!({
        "id": "root", "component": "Frame", "title": "body", "body": "b", "slots": ["s0", "s1"],
        "rows": { "componentId": "row", "path": "/rows" }, "tabs": [{ "s": "x", "child": "t0" }],
        // The condition finds a child and then fails.
        "kind": { "child": "none", "is": 2 },
        "@metadata": { "extensions": { "x": { "@call": "not a call" } } }
    });
    let found: Vec<_> = references(&component, &scope)
        .into_iter()
        .map(|reference| (reference.path, reference.component_id, reference.template))
        .collect();
    let expected = [
        ("/body", "b", None),
        ("/rows/componentId", "row", Some("/rows")),
        ("/slots/0", "s0", None),
        ("/slots/1", "s1", None),
        // Only the member of the union that holds counts, once.
        ("/tabs/0/child", "t0", None),
    ]
    .map(|(path, id, template)| (path.to_owned(), id.to_owned(), template.map(str::to_owned)));
    assert_eq!(found, expected);
    assert_eq!(references(&component, &Scope::new(&catalogs, None)), []);
    assert_eq!(nested_calls(&component), []);

    let mut wrong = component;
    wrong["rows"] = json!({ "componentId": "row", "path": "/~" });
    assert_eq!(
        seen(&check_component(&wrong, &scope)),
        ["VALIDATION_FAILED /rows/path"]
    );

    let inner = json!({ "@call": "@index" });
    let outer = json!({ "@call": "f", "args": { "a": [inner] } });
    let component = json!({ "id": "a", "component": "X", "text": outer });
    let calls = nested_calls(&component);
    assert_eq!(
        calls,
        [
            ("/text".to_owned(), &outer),
            ("/text/args/a/0".to_owned(), &inner)
        ]
    );
}

#[test]
fn the_older_keys_are_read_where_the_catalog_has_no_such_property() {
    let object = |properties: Value| json!({ "type": "object", "properties": properties });
    let written_out = json!({ "id": {}, "catalogId": { "type": "string" },
                              "metadata": { "type": "object", "properties": { "extensions": {} } } });
    let catalogs = [
        load(
            &json!({ "protocolVersion": "1.0", "catalogId": "one", "components": {
            "Label": object(json!({})), "Pager": object(json!({ "metadata": { "type": "string" }, "catalogId": {} })),
            "Early": object(written_out)
        } }),
        ),
        load(
            &json!({ "protocolVersion": "1.0", "catalogId": "two", "components": {
            "Label": object(json!({ "catalogId": { "type": "integer" }, "checks": {} }))
        } }),
        ),
    ];
    let scope = Scope::new(&catalogs, Some("one"));
    let trace = json!({ "extensions": { "x": 1 } });
    let rows = [
        // Undeclared, so it is the standard's.
        (
            json!({ "component": "Label", "metadata": trace, "accessibility": {} }),
            json!({ "component": "Label", "@metadata": trace, "@accessibility": {} }),
        ),
        // The default catalog reads `catalogId`. The catalog it names reads the rest, and has its own `checks`.
        (
            json!({ "component": "Label", "catalogId": "two", "metadata": trace, "checks": 1 }),
            json!({ "component": "Label", "@catalogId": "two", "@metadata": trace, "checks": 1 }),
        ),
        // Declared, so it is the component's own.
        (
            json!({ "component": "Pager", "metadata": "page-2", "catalogId": "page" }),
            json!({ "component": "Pager", "metadata": "page-2", "catalogId": "page" }),
        ),
        // Declared, but only as early catalogs wrote the standard's out beside `id`.
        (
            json!({ "component": "Early", "metadata": trace, "catalogId": "one" }),
            json!({ "component": "Early", "@metadata": trace, "@catalogId": "one" }),
        ),
        // Both forms: left alone, and refused below.
        (
            json!({ "component": "Label", "metadata": trace, "@metadata": trace }),
            json!({ "component": "Label", "metadata": trace, "@metadata": trace }),
        ),
    ];
    for (mut sent, mut read) in rows {
        sent["id"] = json!("a");
        read["id"] = json!("a");
        let conflict = read.get("metadata").is_some() && read.get("@metadata").is_some();
        for kind in ["createSurface", "updateComponents"] {
            let wrap = |component: &Value| json!({ "version": "1.0", kind: { "surfaceId": "s", "components": [component] } });
            let mut message = wrap(&sent);
            read_older_keys(&mut message, &scope);
            assert_eq!(message, wrap(&read), "{sent}");
            let expected: &[&str] = if conflict {
                &["VALIDATION_FAILED /components/0/metadata"]
            } else {
                &[]
            };
            assert_eq!(
                seen(&check_message(&message, &scope)),
                expected,
                "{message}"
            );
        }
    }
    // Without that step an older key is refused: our own messages never carry one.
    let label = json!({ "id": "a", "component": "Label", "metadata": trace });
    assert_eq!(
        seen(&check_component(&label, &scope)),
        ["VALIDATION_FAILED /metadata"]
    );
}

#[test]
fn a_binding_may_not_take_the_place_of_settings_however_the_schema_asks_for_them() {
    let object = json!({ "type": "object" });
    let with_binding = json!({ "properties": { "@path": { "type": "string" } } });
    let asks = [
        object.clone(),
        json!({ "type": ["object", "null"] }),
        json!({ "properties": { "size": {} } }),
        json!({ "required": [] , "additionalProperties": true }),
        json!({ "unevaluatedProperties": { "type": "string" } }),
        json!({ "allOf": [{}, object] }),
        json!({ "anyOf": [{ "type": "string" }, object] }),
    ];
    for schema in asks {
        let problems = one_box(&schema).check_component(&boxed(&json!({ "@path": "/a" })));
        let expected = ["INVALID_RESERVED_KEY /value/@path"];
        assert_eq!(seen(&problems), expected, "{schema}");
    }
    let takes = [
        json!({}),
        json!(true),
        json!({ "description": "Any value." }),
        with_binding.clone(),
        json!({ "allOf": [object, with_binding] }),
        json!({ "anyOf": [object, { "$ref": "common_types.json#/$defs/DataBinding" }] }),
        // What is only asked to choose a branch says nothing about the setting.
        json!({ "if": { "properties": { "a": object }, "required": ["a"] }, "then": {} }),
    ];
    for schema in takes {
        for value in [json!({ "@path": "/a" }), json!({ "a": { "@path": "/a" } })] {
            let problems = one_box(&schema).check_component(&boxed(&value));
            assert_eq!(seen(&problems), [""; 0], "{schema} {value}");
        }
    }
}

/// Box, with a schema for its value and with definitions.
fn defined(schema: &Value, more: &Value) -> Arc<Catalog> {
    load(
        &json!({ "protocolVersion": "1.0", "catalogId": "own", "$defs": more, "components": { "Box": {
        "type": "object", "properties": { "component": { "const": "Box" }, "value": schema } } } }),
    )
}

const TOO_MUCH: [&str; 1] = ["RECURSION_LIMIT_EXCEEDED "];

#[test]
fn a_check_ends_soon_whatever_the_catalog_and_the_message_ask() {
    let start = Instant::now();
    let refused = |what: &str, schema: &Value, more: &Value, value: &Value| {
        let problems = defined(schema, more).check_component(&boxed(value));
        // What was found before the work ran out is not to be trusted, and so not reported.
        assert_eq!(seen(&problems), TOO_MUCH, "{what}");
    };
    let deep = |levels: usize| (0..levels).fold(json!(1), |inner, _| json!([inner]));
    let none = json!({});

    // Each level tries the next twice, in two ways: 4 to the power of 40 visits.
    let twice = json!({ "$ref": "#/$defs/Twice" });
    let doubling = json!({ "Twice": { "oneOf": [{ "items": { "anyOf": [twice, twice] } }, { "items": { "allOf": [twice, twice] } }] } });
    refused("doubling", &twice, &doubling, &deep(40));

    // The most schemas in place at every level, down to the depth limit: the stack must hold.
    let mut chain = json!({ "items": { "$ref": "#/$defs/C0" } });
    let mut definitions = json!({});
    for at in (0..15).rev() {
        definitions[format!("C{at}")] = chain;
        chain = json!({ "$ref": format!("#/$defs/C{at}") });
    }
    refused("open schemas", &chain, &definitions, &deep(48));

    // Whatever grows with the catalog or with the value costs as much as it takes.
    let text = |bytes: usize| json!(format!("a:{}", "b".repeat(bytes)));
    let all = |schema: Value, count: usize| json!({ "allOf": vec![schema; count] });
    let slow: Vec<Value> = (0..200)
        .map(|at| json!({ "pattern": format!("(a*)*b{at}$") }))
        .collect();
    refused(
        "many patterns",
        &json!({ "anyOf": slow }),
        &none,
        &text(100_000),
    );
    // The engine's own count of a pattern halves where a pointer has 32 bits, and with it the cost.
    let large = json!({ "pattern": r"(([a-z]*)*[a-z]{0,1500}){1}\d$" });
    refused("a large pattern", &large, &none, &text(200_000));
    // The engine walks the pattern once before the first character, so no text is free.
    let empty = json!(vec![""; 140_000]);
    let each = json!({ "items": large });
    refused("a large pattern on empty texts", &each, &none, &empty);
    let format = all(json!({ "format": "uri" }), 1_000);
    refused("a format", &format, &none, &text(100_000));
    let length = all(json!({ "maxLength": 1_000_000 }), 1_000);
    refused("a length", &length, &none, &text(100_000));

    let icons: Vec<String> = (0..3_600).map(|at| format!("icon_name_{at}")).collect();
    let icon = json!({ "items": { "enum": icons } });
    refused("a long enum", &icon, &none, &json!(vec!["gone"; 20_000]));
    // A page full of icons is far from that.
    let page = boxed(&json!(vec!["icon_name_3599"; 1_000]));
    assert_eq!(defined(&icon, &none).check_component(&page), []);
    let same = json!({ "Long": { "const": text(200_000) } });
    let long = all(json!({ "$ref": "#/$defs/Long" }), 9_000);
    refused("a long const", &long, &same, &text(200_000));

    let required = json!({ "items": { "required": vec!["a"; 10_000] } });
    refused(
        "required",
        &required,
        &none,
        &json!(vec![json!({ "a": 1 }); 300]),
    );

    let action = all(json!({ "$ref": "common_types.json#/$defs/Action" }), 1_000);
    let keys: BTreeMap<String, usize> = (0..5_000).map(|at| (format!("k{at}"), at)).collect();
    let event = json!({ "event": { "name": "go", "context": keys } });
    refused("a common type", &action, &none, &event);

    let list = json!({ "additionalProperties": { "$ref": "common_types.json#/$defs/ChildList" } });
    let children = json!({ "k".repeat(1_000): vec!["a"; 40_000] });
    refused("paths of references", &list, &none, &children);
    assert_eq!(
        references(
            &boxed(&children),
            &Scope::new(&[defined(&list, &none)], Some("own"))
        ),
        []
    );

    // Which member of a union a value was meant for is a question that costs too.
    let meant = |schema: &str| json!({ "enum": [{}], "allOf": [{ "$ref": schema }] });
    let mut wide = json!({ "D4": {} });
    for at in 0..4 {
        wide[format!("D{at}")] = all(json!({ "$ref": format!("#/$defs/D{}", at + 1) }), 60);
    }
    let either = json!({ "anyOf": [meant("#/$defs/D0"), meant("#/$defs/D0")] });
    refused("the nearest member", &either, &wide, &json!({ "a": 1 }));
    let tag = json!({ "Tag": { "properties": { "a": { "const": text(200_000) } } } });
    let tagged = json!({ "anyOf": vec![meant("#/$defs/Tag"); 2_000] });
    refused("a long tag", &tagged, &tag, &json!({ "a": text(200_000) }));

    assert!(
        start.elapsed() < Duration::from_secs(60),
        "{:?}",
        start.elapsed()
    );
}

#[test]
fn a_check_takes_2_000_000_steps_and_no_more() {
    // Seven steps go to the component, its three properties, and the schemas of two of them. Then one to each item.
    let items = |steps: usize| boxed(&json!(vec![0; steps - 7]));
    let catalogs = [one_box(&json!({ "items": {} }))];
    assert_eq!(catalogs[0].check_component(&items(2_000_000)), []);
    let over = items(2_000_001);
    assert_eq!(seen(&catalogs[0].check_component(&over)), TOO_MUCH);

    // One message has one budget. What comes after its end is not judged, and so not reported.
    let scope = Scope::new(&catalogs, Some("own"));
    let half = items(1_200_000);
    let message = update(&json!([half, half, half]));
    assert_eq!(
        seen(&check_message(&message, &scope)),
        ["RECURSION_LIMIT_EXCEEDED /components/1"]
    );
}

#[test]
fn a_check_opens_200_schemas_inside_each_other_and_no_more() {
    let wrapped = |schemas: usize| {
        let inner = json!({ "items": { "$ref": "#/$defs/Next" } });
        (1..schemas).fold(inner, |inner, _| json!({ "allOf": [inner] }))
    };
    // One for the component, `first` for the value, and 15 for each of the 13 levels in it.
    let value = (0..13).fold(json!(1), |inner, _| json!([inner]));
    let check = |first: usize| {
        let catalog = defined(&wrapped(first), &json!({ "Next": wrapped(14) }));
        seen(&catalog.check_component(&boxed(&value)))
    };
    assert_eq!(check(4), [""; 0]);
    assert_eq!(check(5), TOO_MUCH);
}

#[test]
fn a_path_and_an_id_may_have_1_024_bytes_and_no_more() {
    let catalogs = [one_box(&json!({}))];
    let scope = Scope::new(&catalogs, Some("own"));
    let calls = |name: usize, count: usize| {
        boxed(&json!({ "k".repeat(name): vec![json!({ "@call": "@index" }); count] }))
    };
    // `/value/`, the name, and `/0/@call`.
    let (good, bad) = (calls(1_024 - 15, 1), calls(1_024 - 14, 1));
    assert_eq!(check_component(&good, &scope), []);
    assert_eq!(nested_calls(&good).len(), 1);
    let place = format!("/value/{}/0", "k".repeat(1_010));
    let problems = check_component(&bad, &scope);
    assert_eq!(seen(&problems), [format!("VALIDATION_FAILED {place}")]);
    assert!(problems[0]
        .message
        .ends_with("path is longer than 1024 bytes"));
    assert_eq!(nested_calls(&bad), []);
    assert_eq!(
        seen(&check_call(
            &json!({ "@call": "@index", "args": bad }),
            &scope
        ))
        .len(),
        1
    );

    // One long name over many wrong things, or many names that are long together: one short problem.
    let data = |value: Value| json!({ "version": "1.0", "updateDataModel": { "surfaceId": "s", "value": value } });
    let keys = json!({ "k".repeat(500_000): vec![json!({ "__proto__": 1 }); 3_000] });
    assert_eq!(
        seen(&check_message(&data(keys), &scope)),
        ["VALIDATION_FAILED /value"]
    );
    let nested = (0..40).fold(json!([]), |inner, _| json!({ "k".repeat(100): inner }));
    let problems = check_message(&data(nested), &scope);
    assert_eq!(problems.len(), 1);
    assert!(problems[0].path.len() <= 1_024, "{}", problems[0].path);

    let named = |surface: usize, id: usize| {
        let component = json!({ "id": "i".repeat(id), "component": "Box", "unknown": 1 });
        json!({ "version": "1.0", "updateComponents": { "surfaceId": "s".repeat(surface), "components": [component] } })
    };
    let problems = check_message(&named(1_024, 1_024), &scope);
    assert_eq!(seen(&problems), ["VALIDATION_FAILED /components/0/unknown"]);
    assert_eq!(problems[0].surface_id.len(), 1_024);
    assert_eq!(
        problems[0].component_id.as_ref().map(String::len),
        Some(1_024)
    );
    let problems = check_message(&named(1_025, 1_025), &scope);
    let expected = ["/surfaceId", "/components/0/id", "/components/0/unknown"];
    assert_eq!(
        seen(&problems),
        expected.map(|path| format!("VALIDATION_FAILED {path}"))
    );
    for problem in problems {
        assert_eq!(
            (problem.surface_id.as_str(), problem.component_id),
            ("", None)
        );
    }
}

#[test]
fn a_report_stays_short() {
    let catalogs = [basic()];
    let scope = Scope::new(&catalogs, Some(catalogs[0].id()));
    let many: Vec<Value> = (0..5_000)
        .map(|at| json!({ "id": format!("c{at}"), "component": "Text", "text": at }))
        .collect();
    let problems = check_message(&update(&json!(many)), &scope);
    assert_eq!(problems.len(), 100);
    let one =
        json!([{ "id": "a", "component": "ChoicePicker", "value": [], "options": vec![5; 5_000] }]);
    assert_eq!(check_message(&update(&one), &scope).len(), 100);

    // A sentence repeats only so much of a catalog.
    let says = |schema: Value| {
        let problems = one_box(&schema).check_component(&boxed(&json!("x")));
        assert_eq!(problems.len(), 1);
        problems[0].message.clone()
    };
    let long = "a".repeat(5_000);
    assert_eq!(
        says(json!({ "enum": ["a", "b"] })),
        r#"/value must be one of "a", "b""#
    );
    let some = says(json!({ "enum": (0..5_000).collect::<Vec<_>>() }));
    assert!(
        some.starts_with("/value must be one of 0, 1, 2, ") && some.ends_with(" more"),
        "{some}"
    );
    assert!(some.len() < 4_000, "{} bytes", some.len());
    assert_eq!(
        says(json!({ "const": long })),
        "/value must be a value its catalog lists"
    );
    assert_eq!(says(json!({ "pattern": "^a+$" })), "/value must match ^a+$");
    assert_eq!(
        says(json!({ "pattern": format!("{long}$") })),
        "/value must match the pattern its catalog gives"
    );
}

#[test]
fn no_message_makes_a_check_panic() {
    fn places(value: &Value, path: &str, found: &mut Vec<String>) {
        found.push(path.to_owned());
        let children: Vec<(String, &Value)> = match value {
            Value::Object(object) => object
                .iter()
                .map(|(name, child)| (name.clone(), child))
                .collect(),
            Value::Array(items) => items
                .iter()
                .enumerate()
                .map(|(at, child)| (at.to_string(), child))
                .collect(),
            _ => Vec::new(),
        };
        for (name, child) in children {
            places(
                child,
                &format!("{path}/{}", name.replace('~', "~0").replace('/', "~1")),
                found,
            );
        }
    }
    let catalogs = [basic()];
    let scope = Scope::new(&catalogs, Some(catalogs[0].id()));
    let odd = [
        json!(null),
        json!(-1e300),
        json!("\u{0}~2/é"),
        json!([[], {}]),
        json!({ "": { "@call": null } }),
        json!({ "@call": "@index", "@path": 5, "args": [1] }),
        json!({ "componentId": 1, "path": "~" }),
    ];
    let mut outcomes = BTreeMap::from([(true, 0), (false, 0)]);
    let mut files: Vec<PathBuf> = fs::read_dir(upstream("catalogs/basic/v1/examples"))
        .expect("the examples")
        .map(|entry| entry.expect("a readable entry").path())
        .collect();
    files.sort();
    for path in files.iter().step_by(4) {
        for message in read(path)["messages"].as_array().expect("messages") {
            let mut found = Vec::new();
            places(message, "", &mut found);
            for (at, path) in found.iter().enumerate() {
                let mut message = message.clone();
                *message.pointer_mut(path).expect("a place in the message") =
                    odd[at % odd.len()].clone();
                read_older_keys(&mut message, &scope);
                let accepted = check_message(&message, &scope).is_empty();
                *outcomes.entry(accepted).or_default() += 1;
                for component in message["updateComponents"]["components"]
                    .as_array()
                    .into_iter()
                    .flatten()
                {
                    let _ = (references(component, &scope), nested_calls(component));
                }
            }
        }
    }
    println!(
        "{} odd messages refused, {} accepted",
        outcomes[&false], outcomes[&true]
    );
    assert!(
        outcomes[&false] > 900 && outcomes[&true] > 20,
        "{outcomes:?}"
    );
}
