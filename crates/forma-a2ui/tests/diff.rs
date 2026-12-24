//! What is sent when a surface changes.
#![allow(clippy::print_stdout)] // the counts are part of the report

use std::sync::Arc;
use std::thread;

use forma_a2ui::types::{AgentToRendererMessage, ErrorCode};
use forma_a2ui::{
    diff, references, Catalog, Difference, Scope, Surface, ValidationConfig, Validator,
};
use serde_json::{json, Map, Value};

#[path = "support/pairs.rs"]
#[allow(unreachable_pub, dead_code)] // the example uses the rest of it
mod pairs;

fn bytes(messages: &[AgentToRendererMessage]) -> usize {
    let lengths = messages
        .iter()
        .map(|message| json!(message).to_string().len());
    lengths.sum()
}

/// A page with the Basic Catalog that shows a surface.
fn page(surface: &Surface) -> Validator {
    let mut page = Validator::new(vec![pairs::basic()], ValidationConfig::outgoing());
    let paint = json!(surface.paint().expect("it can be painted"));
    assert_eq!(page.check(&paint), Ok(()));
    assert_eq!(page.complete(pairs::SURFACE), Ok(()));
    page
}

/// What a page draws from: the components that the root reaches, and the data.
fn shown(page: &Validator) -> Value {
    let state = page.surface(pairs::SURFACE).expect("the surface is there");
    let catalogs = [pairs::basic()];
    let scope = Scope::new(&catalogs, state.catalog_id());
    let mut open = vec!["root".to_owned()];
    let mut components = Map::new();
    while let Some(id) = open.pop() {
        if !components.contains_key(&id) {
            let component = state.component(&id).expect("every component is there");
            let children = references(component, &scope).into_iter();
            open.extend(children.map(|child| child.component_id));
            components.insert(id, component.clone());
        }
    }
    json!({ "components": components, "data": state.data() })
}

/// Applies the difference of 1,500 pairs, and counts what it was.
fn hold(seed: u64) -> [usize; 4] {
    let [mut changed, mut same, mut painted, mut left_behind] = [0; 4];
    for (index, (old, new)) in pairs::pairs(seed, 1_500).enumerate() {
        let place = format!("pair {index} of seed {seed}");
        let expected = shown(&page(&new));
        let paint = new.paint().expect("it can be painted");
        let messages = match diff(&old, &new).expect("it can be painted") {
            Difference::Changes(messages) => messages,
            Difference::FullPaint(message) => {
                assert_eq!(*message, paint, "{place}");
                painted += 1;
                continue;
            }
        };
        assert!(bytes(&messages) <= bytes(&[paint]), "{place}");

        let mut page = page(&old);
        let equal = shown(&page) == expected;
        assert_eq!(messages.is_empty(), equal, "{place}");
        for message in &messages {
            assert_eq!(page.check(&json!(message)), Ok(()), "{place}");
        }
        assert_eq!(page.complete(pairs::SURFACE), Ok(()), "{place}");
        assert_eq!(shown(&page), expected, "{place}");

        changed += usize::from(!equal);
        same += usize::from(equal);
        let components = expected["components"]
            .as_object()
            .map_or(0, serde_json::Map::len);
        let there = page
            .surface(pairs::SURFACE)
            .map_or(0, |state| state.component_ids().count());
        left_behind += usize::from(there > components);
    }
    [changed, same, painted, left_behind]
}

#[test]
fn applying_the_difference_gives_the_new_surface() {
    let counts = thread::scope(|scope| {
        let seeds = [483, 1, 2, 3].map(|seed| scope.spawn(move || hold(seed)));
        seeds.map(|seed| seed.join().expect("every pair holds"))
    });
    let [changed, same, painted, left_behind] = counts.into_iter().fold([0; 4], |sum, more| {
        std::array::from_fn(|at| sum[at] + more[at])
    });
    // Each kind has to come up often enough to mean something.
    let counts = format!("{changed} changed, {same} the same, {painted} painted, {left_behind} left a component behind");
    println!("{counts}");
    assert!(
        changed > 5_000 && same > 50 && painted > 50 && left_behind > 200,
        "{counts}"
    );
}

/// What a surface no longer has stays on the page, and a later surface may use the id again.
#[test]
fn a_page_that_got_many_differences_shows_the_last_surface() {
    let (mut applied, mut left_behind) = (0, 0);
    for seed in 0..40 {
        let surfaces = pairs::sequence(seed, 20);
        let mut page = page(&surfaces[0]);
        for pair in surfaces.windows(2) {
            let Difference::Changes(messages) =
                diff(&pair[0], &pair[1]).expect("it can be painted")
            else {
                page = self::page(&pair[1]);
                continue;
            };
            for message in &messages {
                assert_eq!(page.check(&json!(message)), Ok(()), "seed {seed}");
            }
            let fresh = self::page(&pair[1]);
            assert_eq!(shown(&page), shown(&fresh), "seed {seed}");
            let ids = |page: &Validator| {
                let state = page.surface(pairs::SURFACE);
                state.map_or(0, |state| state.component_ids().count())
            };
            applied += 1;
            left_behind += usize::from(ids(&page) > ids(&fresh));
        }
    }
    println!("{applied} applied, {left_behind} on a page that held more");
    assert!(applied > 600 && left_behind > 300);
}

/// The messages of a difference, or `None` for a full paint.
fn changes(old: &Surface, new: &Surface) -> Option<Vec<Value>> {
    match diff(old, new).expect("the new surface can be painted") {
        Difference::Changes(messages) => Some(messages.iter().map(|it| json!(it)).collect()),
        Difference::FullPaint(paint) => {
            assert_eq!(*paint, new.paint().expect("it can be painted"));
            None
        }
    }
}

/// Boxes, texts, and a grid that takes nothing but cells.
fn own() -> Arc<Catalog> {
    let children = json!({ "$ref": "common_types.json#/$defs/ChildList" });
    let text = json!({ "$ref": "common_types.json#/$defs/DynamicString" });
    let catalog = Catalog::from_json(&json!({
        "protocolVersion": "1.0", "catalogId": "own",
        "components": {
            "Box": { "type": "object", "properties": { "children": children } },
            "Text": { "type": "object", "properties": { "text": text } },
            "Grid": { "type": "object", "allowedChildren": ["Cell"], "properties": { "children": children } },
            "Cell": { "type": "object" }
        }
    }));
    Arc::new(catalog.expect("the catalog loads"))
}

fn surface(components: &[(&str, &str, Value)], data: &Value) -> Surface {
    let mut surface = Surface::new("s", &[own()]).expect("the id is right");
    surface.data("/", data.clone()).expect("the data is right");
    for (id, component, settings) in components {
        let added = surface.component(id, component, settings.clone());
        added.expect("the component is right");
    }
    surface
}

/// A surface with this data that is large enough for a full paint to be no choice.
fn with_data(data: &Value) -> Surface {
    surface(
        &[("root", "Text", json!({ "text": "long ".repeat(400) }))],
        data,
    )
}

fn write(path: &str, value: &Value) -> Value {
    json!({ "version": "1.0", "updateDataModel": { "surfaceId": "s", "path": path, "value": value } })
}

fn update(components: &Value) -> Value {
    json!({ "version": "1.0", "updateComponents": { "surfaceId": "s", "components": components } })
}

/// Rows that are long, so that a list of them is.
fn rows(notes: &[&str]) -> Value {
    let row = |note: &&str| json!({ "note": note, "text": "x".repeat(300) });
    notes.iter().map(row).collect()
}

#[test]
fn data_is_written_where_it_changed_and_nowhere_else() {
    let table = [
        // A person may have typed into what did not change, so it is left alone, although one write of all of
        // it would be shorter.
        (
            json!({ "sum": 1, "total": 1, "note": "" }),
            json!({ "sum": 2, "total": 2, "note": "" }),
            vec![write("/sum", &json!(2)), write("/total", &json!(2))],
        ),
        (
            json!({ "form": { "a": { "n": 1, "note": "" }, "b": 1 } }),
            json!({ "form": { "a": { "n": 2, "note": "" }, "b": 2 } }),
            vec![write("/form/a/n", &json!(2)), write("/form/b", &json!(2))],
        ),
        // So it is in the rows of a list, and in a row that did not change at all.
        (
            json!({ "rows": [{ "qty": "", "price": 1 }, { "qty": "", "price": 2 }] }),
            json!({ "rows": [{ "qty": "", "price": 3 }, { "qty": "", "price": 4 }] }),
            vec![
                write("/rows/0/price", &json!(3)),
                write("/rows/1/price", &json!(4)),
            ],
        ),
        (
            json!({ "k": 0, "rows": [[{ "qty": "" }], { "n": 1 }, { "n": 2 }] }),
            json!({ "k": 0, "rows": [[{ "qty": "" }], { "n": 3 }, { "n": 4 }] }),
            vec![write("/rows/1/n", &json!(3)), write("/rows/2/n", &json!(4))],
        ),
        // In a list that got longer the rows may have moved, and what was typed has no row to stay in.
        (
            json!({ "k": 0, "rows": [{ "qty": "", "n": 1 }, { "qty": "", "n": 2 }] }),
            json!({ "k": 0, "rows": [{ "qty": "", "n": 3 }, { "qty": "", "n": 1 }, { "qty": "", "n": 2 }] }),
            vec![write(
                "/rows",
                &json!([{ "qty": "", "n": 3 }, { "qty": "", "n": 1 }, { "qty": "", "n": 2 }]),
            )],
        ),
        // An object of which nothing stays is written whole.
        (
            json!({ "k": 0, "sum": { "a": 1, "b": 1 } }),
            json!({ "k": 0, "sum": { "a": 2, "b": 2 } }),
            vec![write("/sum", &json!({ "a": 2, "b": 2 }))],
        ),
        (
            json!({ "k": 0, "gone": 2 }),
            json!({ "k": 0 }),
            vec![write("/gone", &json!(null))],
        ),
        // Names that need escaping, and an index that is a name in an object.
        (
            json!({ "m~n": { "x/y": 1, "0": 1, "z": 0 } }),
            json!({ "m~n": { "x/y": 2, "0": 2, "z": 0 } }),
            vec![write("/m~0n/0", &json!(2)), write("/m~0n/x~1y", &json!(2))],
        ),
        // A write of null deletes, so a null that has to be there comes with what is around it.
        (
            json!({ "k": 0, "a": { "b": 1, "c": 1 } }),
            json!({ "k": 0, "a": { "b": null, "c": 1 } }),
            vec![write("/a", &json!({ "b": null, "c": 1 }))],
        ),
        (
            json!({ "k": 0, "a": { "c": 1 } }),
            json!({ "k": 0, "a": { "b": null, "c": 1 } }),
            vec![write("/a", &json!({ "b": null, "c": 1 }))],
        ),
        (
            json!({ "k": 0, "a": { "b": null, "c": 1 } }),
            json!({ "k": 0, "a": { "c": 1 } }),
            vec![write("/a/b", &json!(null))],
        ),
        // The standard drops an empty segment, so a member without a name has no path.
        (
            json!({ "k": 0, "a": { "": 1, "c": 1 } }),
            json!({ "k": 0, "a": { "": 2, "c": 1 } }),
            vec![write("/a", &json!({ "": 2, "c": 1 }))],
        ),
        // One row changed, one more at the end, and one in the middle, which moves those after it.
        (
            json!({ "rows": rows(&["a", "b", "c"]) }),
            json!({ "rows": rows(&["a", "x", "c"]) }),
            vec![write("/rows/1/note", &json!("x"))],
        ),
        (
            json!({ "rows": rows(&["a", "b"]) }),
            json!({ "rows": rows(&["a", "b", "c"]) }),
            vec![write("/rows/2", &rows(&["c"])[0])],
        ),
        (
            json!({ "rows": rows(&["a", "b"]) }),
            json!({ "rows": rows(&["a", "x", "b"]) }),
            vec![
                write("/rows/1/note", &json!("x")),
                write("/rows/2", &rows(&["b"])[0]),
            ],
        ),
        // No write takes an item out of a list, and many small items are shorter as one list.
        (
            json!({ "k": 0, "rows": [1, 2, 3] }),
            json!({ "k": 0, "rows": [1, 3] }),
            vec![write("/rows", &json!([1, 3]))],
        ),
        (
            json!({ "k": 0, "n": [1, 2, 3, 4] }),
            json!({ "k": 0, "n": [1, 5, 6, 7] }),
            vec![write("/n", &json!([1, 5, 6, 7]))],
        ),
        // A delete leaves a null in a list, and does nothing past its end.
        (
            json!({ "k": 0, "n": [1, "x".repeat(99)] }),
            json!({ "k": 0, "n": [null, "x".repeat(99)] }),
            vec![write("/n/0", &json!(null))],
        ),
        (
            json!({ "k": 0, "n": [1] }),
            json!({ "k": 0, "n": [1, null] }),
            vec![write("/n", &json!([1, null]))],
        ),
        // Another kind of value under the same name.
        (
            json!({ "k": 0, "n": [1] }),
            json!({ "k": 0, "n": { "0": 1 } }),
            vec![write("/n", &json!({ "0": 1 }))],
        ),
    ];
    for (old, new, expected) in table {
        let (from, to) = (with_data(&old), with_data(&new));
        assert_eq!(changes(&from, &to), Some(expected), "{old} to {new}");
        assert_eq!(changes(&to, &to), Some(Vec::new()), "{new}");
    }
    // Nothing of the data stays, so it is one write of all of it, which needs no path.
    let messages = changes(
        &with_data(&json!({ "a": 1 })),
        &with_data(&json!({ "b": 2 })),
    );
    let all = json!({ "surfaceId": "s", "value": { "b": 2 } });
    assert_eq!(
        messages,
        Some(vec![json!({ "version": "1.0", "updateDataModel": all })])
    );
}

#[test]
fn a_row_of_components_is_added_without_the_others() {
    let text = |id: &'static str| (id, "Text", json!({ "text": format!("the text of {id}") }));
    let old = surface(
        &[
            ("root", "Box", json!({ "children": ["a", "b"] })),
            text("a"),
            text("b"),
        ],
        &json!({}),
    );
    let new = surface(
        &[
            ("root", "Box", json!({ "children": ["a", "x", "b"] })),
            text("a"),
            text("x"),
            text("b"),
        ],
        &json!({}),
    );
    let list = json!({ "id": "root", "component": "Box", "children": ["a", "x", "b"] });
    let added = json!({ "id": "x", "component": "Text", "text": "the text of x" });
    assert_eq!(
        changes(&old, &new),
        Some(vec![update(&json!([list, added]))])
    );
    // Back again: the one that is left behind costs nothing.
    let list = json!({ "id": "root", "component": "Box", "children": ["a", "b"] });
    assert_eq!(changes(&new, &old), Some(vec![update(&json!([list]))]));
}

#[test]
fn what_only_a_creation_can_say_is_a_full_paint() {
    let old = with_data(&json!({ "n": 1 }));
    let same = with_data(&json!({ "n": 1 }));
    assert_eq!(changes(&old, &same), Some(Vec::new()));

    let mut returning = same.clone();
    returning.send_data_model();
    assert_eq!(changes(&old, &returning), None);

    let build = |id: &str, catalogs: &[Arc<Catalog>]| {
        let mut surface = Surface::new(id, catalogs).expect("the id is right");
        let settings = json!({ "text": "x", "@catalogId": "own" });
        surface
            .component("root", "Text", settings)
            .expect("the component is right");
        surface
    };
    let one = build("s", &[own()]);
    assert_eq!(
        changes(&one, &build("s", &[own(), pairs::basic()])),
        Some(Vec::new())
    );
    assert_eq!(changes(&one, &build("other", &[own()])), None);
    assert_eq!(changes(&one, &build("s", &[pairs::basic(), own()])), None);
}

#[test]
fn a_change_that_the_page_would_refuse_is_a_full_paint() {
    // The grid stays on the page, still names `c`, and takes nothing but cells.
    let old = surface(
        &[
            ("root", "Box", json!({ "children": ["g"] })),
            ("g", "Grid", json!({ "children": ["c"] })),
            ("c", "Cell", json!({})),
        ],
        &json!({}),
    );
    let mut padded = vec![
        ("root", "Box", json!({ "children": ["c", "p"] })),
        ("p", "Text", json!({ "text": "x".repeat(900) })),
    ];
    let cell = [padded.clone(), vec![("c", "Cell", json!({}))]].concat();
    assert!(changes(&old, &surface(&cell, &json!({}))).is_some());
    padded.push(("c", "Text", json!({ "text": "now a text" })));
    assert_eq!(changes(&old, &surface(&padded, &json!({}))), None);

    // A page that never could show the old surface has nothing to change.
    let mut broken = Surface::new("s", &[own()]).expect("the id is right");
    broken.data("/n", json!(1)).expect("the data is right");
    broken
        .component("a", "Text", json!({ "text": "x" }))
        .expect("the component is right");
    let whole = with_data(&json!({ "n": 1 }));
    assert_eq!(changes(&broken, &whole), None);
    assert!(
        diff(&whole, &broken).is_err(),
        "and what cannot be painted is no answer at all"
    );
}

/// The differ knows the old surface and none before it, so a component that was left behind earlier can make
/// the page refuse a change. A server that keeps a `Validator` for the page finds out before it sends.
#[test]
fn a_component_left_behind_earlier_can_make_the_page_refuse_a_change() {
    // Long enough for a full paint to be no choice.
    let screen = |children: Value, more: &[(&str, &str, Value)]| {
        let long = ("p", "Text", json!({ "text": "x".repeat(900) }));
        let root = ("root", "Box", json!({ "children": children }));
        surface(&[&[root, long], more].concat(), &json!({}))
    };
    let first = screen(
        json!(["g", "p"]),
        &[
            ("g", "Grid", json!({ "children": ["c"] })),
            ("c", "Cell", json!({})),
        ],
    );
    let second = screen(json!(["p"]), &[]);
    let third = screen(json!(["c", "p"]), &[("c", "Text", json!({ "text": "x" }))]);

    let mut page = Validator::new(vec![own()], ValidationConfig::outgoing());
    let paint = json!(first.paint().expect("it can be painted"));
    assert_eq!(page.check(&paint), Ok(()));
    for message in changes(&first, &second).expect("a change") {
        assert_eq!(page.check(&message), Ok(()));
    }
    let last = changes(&second, &third).expect("a change");
    assert_eq!(last.len(), 1);
    let refused = page.check(&last[0]).expect_err("the grid still names `c`");
    assert!(
        refused
            .iter()
            .any(|it| it.code == ErrorCode::UnallowedChild),
        "{refused:?}"
    );

    // The full paint that follows puts it right.
    let delete = json!({ "version": "1.0", "deleteSurface": { "surfaceId": "s" } });
    let paint = json!(third.paint().expect("it can be painted"));
    assert_eq!(page.check(&delete), Ok(()));
    assert_eq!(page.check(&paint), Ok(()));
}

/// The page draws at most 10,000 nodes, also between two messages.
#[test]
fn no_surface_on_the_way_draws_too_much() {
    let list = |path: &str| json!({ "children": { "componentId": "row", "path": path } });
    let texts = |count: usize| Value::from(vec![0; count]);
    let long = || ("long", "Text", json!({ "text": "x".repeat(900) }));

    // One list gets shorter and one longer. The shorter one comes first, whatever its name.
    let two = |a: usize, b: usize| {
        let components = [
            (
                "root",
                "Box",
                json!({ "children": ["of_a", "of_b", "long"] }),
            ),
            ("of_a", "Box", list("/a")),
            ("of_b", "Box", list("/b")),
            ("row", "Text", json!({ "text": "x" })),
            long(),
        ];
        surface(
            &components,
            &json!({ "a": texts(a), "b": texts(b), "k": 0 }),
        )
    };
    let writes =
        |short: &str, long: &str| Some(vec![write(short, &texts(1)), write(long, &texts(9_000))]);
    assert_eq!(changes(&two(9_000, 1), &two(1, 9_000)), writes("/a", "/b"));
    assert_eq!(changes(&two(1, 9_000), &two(9_000, 1)), writes("/b", "/a"));

    // A row draws less while there are more rows, so here the components come first.
    let table = |row: Value, count: usize| {
        let kind = if row["text"].is_null() { "Box" } else { "Text" };
        let mut components = vec![
            ("root", "Box", json!({ "children": ["table", "long"] })),
            ("table", "Box", list("/a")),
            ("row", kind, row),
            long(),
        ];
        if kind == "Box" {
            components.push(("one", "Text", json!({ "text": "x" })));
            components.push(("two", "Text", json!({ "text": "x" })));
        }
        surface(&components, &json!({ "a": texts(count), "k": 0 }))
    };
    let (thick, thin) = (
        table(json!({ "children": ["one", "two"] }), 3_000),
        table(json!({ "text": "x" }), 9_000),
    );
    let row = json!({ "id": "row", "component": "Text", "text": "x" });
    let expected = vec![update(&json!([row])), write("/a", &texts(9_000))];
    assert_eq!(changes(&thick, &thin), Some(expected));
}

/// A full paint would carry all of the data, so an object that keeps a member is written whole before that.
#[test]
fn an_object_is_written_whole_before_the_surface_is_painted() {
    // One by one, the twenty numbers are more bytes than the paint.
    let kpi = |value: usize| {
        let numbers = (0..20).map(|index| (format!("m{index}"), json!(value)));
        let unit = ("unit".to_owned(), json!("EUR"));
        Value::Object(numbers.chain([unit]).collect())
    };
    let small = |value: usize| {
        let ids: Vec<String> = (0..10).map(|index| format!("t{index}")).collect();
        let mut components = vec![("root", "Box", json!({ "children": ids }))];
        for (index, id) in ids.iter().enumerate() {
            let text = json!({ "text": { "@path": format!("/kpi/m{index}") } });
            components.push((id, "Text", text));
        }
        let data = json!({ "kpi": kpi(value), "form": { "note": "" } });
        surface(&components, &data)
    };
    let expected = vec![write("/kpi", &kpi(2))];
    assert_eq!(changes(&small(1), &small(2)), Some(expected));

    // Only as much as it takes: the form did not change, so it is not sent, however deep it all is.
    let page = |at: &str, value: usize| {
        let ids: Vec<String> = (0..10).map(|index| format!("t{index}")).collect();
        let mut components = vec![("root", "Box", json!({ "children": ids }))];
        for (index, id) in ids.iter().enumerate() {
            let text = json!({ "text": { "@path": format!("{at}/kpi/m{index}") } });
            components.push((id, "Text", text));
        }
        let data = json!({ "kpi": kpi(value), "form": { "note": "" }, "updated": value });
        let data = match at.strip_prefix('/') {
            Some(name) => json!({ name: data }),
            None => data,
        };
        surface(&components, &data)
    };
    for at in ["", "/page"] {
        let expected = vec![
            write(&format!("{at}/kpi"), &kpi(2)),
            write(&format!("{at}/updated"), &json!(2)),
        ];
        assert_eq!(changes(&page(at, 1), &page(at, 2)), Some(expected));
    }

    // Where the members of the root are more bytes than the paint too, the root is written whole.
    let flat = |value: usize| {
        let numbers = (0..100).map(|index| (format!("m{index}"), json!(value)));
        let form = ("form".to_owned(), json!({ "note": "" }));
        Value::Object(numbers.chain([form]).collect())
    };
    let whole =
        json!({ "version": "1.0", "updateDataModel": { "surfaceId": "s", "value": flat(2) } });
    let messages = changes(&with_data(&flat(1)), &with_data(&flat(2)));
    assert_eq!(messages, Some(vec![whole]));

    // Each member is a message of its own, and a page keeps 200. The long one that stays makes the
    // members fewer bytes than the object.
    let members = |count: usize, value: usize| {
        let members = (0..count).map(|index| (format!("m{index}"), json!(value)));
        let long = ("k".to_owned(), json!("x".repeat(40_000)));
        Value::Object(members.chain([long]).collect())
    };
    let inside = |count: usize, value: usize| {
        with_data(&json!({ "form": { "note": "" }, "it": members(count, value) }))
    };
    let messages = changes(&inside(200, 1), &inside(200, 2));
    assert_eq!(messages.map(|it| it.len()), Some(200));
    let messages = changes(&inside(201, 1), &inside(201, 2));
    assert_eq!(messages, Some(vec![write("/it", &members(201, 2))]));

    // The components are a message too.
    let with_text = |text: &str, value: usize| {
        let components = [
            ("root", "Box", json!({ "children": ["short", "long"] })),
            ("short", "Text", json!({ "text": text })),
            ("long", "Text", json!({ "text": "x".repeat(900) })),
        ];
        let data = json!({ "k": 0, "it": members(200, value) });
        surface(&components, &data)
    };
    let expected = vec![
        write("/it", &members(200, 2)),
        update(&json!([{ "id": "short", "component": "Text", "text": "b" }])),
    ];
    let messages = changes(&with_text("a", 1), &with_text("b", 2));
    assert_eq!(messages, Some(expected));
}

/// A person can type at a path that the data does not name. The differ cannot know of it.
#[test]
fn only_a_path_with_a_first_value_keeps_what_was_typed() {
    let typed_after = |old: &Value, new: &Value| {
        let mut page = Validator::new(vec![own()], ValidationConfig::outgoing());
        let paint = json!(with_data(old).paint().expect("it can be painted"));
        assert_eq!(page.check(&paint), Ok(()));
        assert_eq!(page.check(&write("/note", &json!("typed"))), Ok(()));
        for message in changes(&with_data(old), &with_data(new)).expect("messages") {
            assert_eq!(page.check(&message), Ok(()));
        }
        let state = page.surface("s").expect("the surface is there");
        state.data()["note"].clone()
    };
    let named = |value: usize| json!({ "a": value, "b": value, "note": "" });
    assert_eq!(typed_after(&named(1), &named(2)), "typed");
    let without = |value: usize| json!({ "a": value, "b": value });
    assert_eq!(typed_after(&without(1), &without(2)), Value::Null);
}

#[test]
fn a_change_that_costs_more_than_the_surface_is_a_full_paint() {
    let small = |text: &str| {
        surface(
            &[("root", "Text", json!({ "text": text }))],
            &json!({ "a": text, "k": 0 }),
        )
    };
    assert_eq!(changes(&small("one"), &small("two")), None);

    // An index past 10,000 cannot be written, so the list is.
    let list = |last: &str| {
        let mut items = vec![json!(0); 10_002];
        items[10_001] = json!(last);
        with_data(&json!({ "k": 0, "n": items }))
    };
    let messages = changes(&list("a"), &list("b")).expect("one message");
    assert_eq!(messages[0]["updateDataModel"]["path"], "/n");
}
