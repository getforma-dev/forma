//! How much one surface may be and may ask for, before a server writes it (AS-5): the two caps on size, the budget of
//! one drawing, and how deep it may go.

use std::time::Instant;

use forma_a2ui::ssr::{RenderError, MAX_BLOCK, MAX_HTML};
use serde_json::{json, Value};

use crate::support::{block_text, keys_of, tree_of, Stage};

type Components = Vec<(&'static str, &'static str, Value)>;

/// A list with one `row` for each entry of `/rows`.
fn rows_of(row: (&'static str, Value)) -> Components {
    vec![
        (
            "root",
            "List",
            json!({ "children": { "componentId": "row", "path": "/rows" } }),
        ),
        ("row", row.0, row.1),
    ]
}

fn so_many(rows: usize) -> Value {
    json!({ "rows": vec![0; rows] })
}

/// Far more than any of these takes, also on a busy machine: 1 to 6 seconds without optimization. What they guard
/// against took minutes with it.
const SOON: std::time::Duration = std::time::Duration::from_secs(90);

#[test]
fn a_surface_past_the_html_cap_is_refused_and_one_at_the_cap_is_written() {
    let stage = Stage::new();
    // Thousands of fields, whose HTML is many times their message, and one text to fill up to the byte.
    let filled = |padding: usize| {
        let components = vec![
            ("root", "Column", json!({ "children": ["list", "padding"] })),
            (
                "list",
                "List",
                json!({ "children": { "componentId": "row", "path": "/rows" } }),
            ),
            (
                "row",
                "TextField",
                json!({ "label": "Name", "value": "Ada" }),
            ),
            ("padding", "Text", json!({ "text": "a".repeat(padding) })),
        ];
        stage.render(&stage.surface(&components, so_many(2_500)))
    };
    let short = filled(1).expect("under the cap");
    let room = MAX_HTML - tree_of(&short).len();
    assert!(
        room < 900_000,
        "the fields alone are near the cap: {room} bytes are left"
    );

    let full = filled(1 + room).expect("at the cap");
    assert_eq!(tree_of(&full).len(), MAX_HTML);
    assert_eq!(filled(2 + room), Err(RenderError::TooLarge));
    // The block of it is small: the cap on the HTML is what refused it.
    assert!(block_text(&full).len() < MAX_BLOCK);
}

#[test]
fn a_paint_past_the_block_cap_is_not_served() {
    let stage = Stage::new();
    // Data that nothing draws is in the block all the same: a page that takes over needs all of it.
    let with = |unseen: usize| {
        let surface = stage.surface(
            &[("root", "Text", json!({ "text": "Small" }))],
            json!({ "unseen": "a".repeat(unseen) }),
        );
        stage.render(&surface)
    };
    let small = with(0).expect("a small one");
    let room = MAX_BLOCK - block_text(&small).len();
    let full = with(room).expect("at the cap");
    assert_eq!(block_text(&full).len(), MAX_BLOCK);
    assert_eq!(with(room + 1), Err(RenderError::TooLarge));
    // A `<` takes six bytes there, and counts as six.
    let surface = stage.surface(
        &[("root", "Text", json!({ "text": "Small" }))],
        json!({ "unseen": "<".repeat(room / 6 + 1) }),
    );
    assert_eq!(stage.render(&surface), Err(RenderError::TooLarge));
}

#[test]
fn rows_that_each_read_one_large_text_refuse_the_surface() {
    let stage = Stage::new();
    // A few hundred bytes of message: each row asks for the length of the same text of 500,000 characters.
    let asks = json!({ "@call": "length", "args": { "value": { "@path": "/large" }, "min": 1 } });
    let components = rows_of(("CheckBox", json!({ "label": "Long enough", "value": asks })));
    let with = |rows: usize| {
        let mut data = so_many(rows);
        data["large"] = json!("a".repeat(500_000));
        stage.render(&stage.surface(&components, data))
    };
    // Twenty rows are the ten million characters that one drawing may work on.
    let drawn = with(20).expect("twenty rows");
    assert_eq!(keys_of(&drawn).len(), 21);
    assert_eq!(with(21), Err(RenderError::TooLarge));
    assert_eq!(with(30), Err(RenderError::TooLarge));
}

#[test]
fn thousands_of_rules_in_every_row_refuse_the_surface_soon() {
    let stage = Stage::new();
    // Nothing in it is text, so no cap on characters sees it: a thousand rules in each of 9,000 rows.
    let rule =
        json!({ "condition": { "@call": "not", "args": { "value": false } }, "message": "Never." });
    let components = rows_of((
        "CheckBox",
        json!({ "label": "Agree", "value": true, "@checks": vec![rule; 1_000] }),
    ));
    let surface = stage.surface(&components, so_many(9_000));
    let started = Instant::now();
    assert_eq!(stage.render(&surface), Err(RenderError::TooLarge));
    // A million values are looked at and no more: 333 of the rows. In an unoptimized build that takes under a second.
    assert!(started.elapsed() < SOON, "{:?}", started.elapsed());
    // A hundred rows of them are drawn.
    assert!(stage
        .render(&stage.surface(&components, so_many(100)))
        .is_ok());
}

#[test]
fn a_drawing_that_reads_more_places_than_a_page_listens_to_is_refused() {
    let stage = Stage::new();
    // Twenty places in each row. A page listens to 100,000 of them, and leaves out what comes after.
    let twenty = "${a}".repeat(20);
    let components = rows_of((
        "Text",
        json!({ "text": { "@call": "formatString", "args": { "value": twenty } } }),
    ));
    let with = |rows: usize| {
        stage.render(&stage.surface(
            &components,
            json!({ "rows": vec![json!({ "a": 1 }); rows] }),
        ))
    };
    // The list itself is one place more.
    assert!(with(4_999).is_ok());
    assert_eq!(with(5_000), Err(RenderError::TooLarge));
    // A long path counts as several places: one more for each 128 characters, so eight for one of 1,001.
    let long = json!({ "@path": format!("/{}", "n".repeat(1_000)) });
    let components = rows_of(("Image", json!({ "url": long, "description": long })));
    let with = |rows: usize| stage.render(&stage.surface(&components, so_many(rows)));
    assert!(with(6_249).is_ok());
    assert_eq!(with(6_250), Err(RenderError::TooLarge));
}

#[test]
fn each_surface_starts_with_a_full_budget() {
    let stage = Stage::new();
    let asks = json!({ "@call": "length", "args": { "value": { "@path": "/large" }, "min": 1 } });
    let components = rows_of(("CheckBox", json!({ "label": "Long enough", "value": asks })));
    let mut data = so_many(20);
    data["large"] = json!("a".repeat(500_000));
    // Each of these spends all that one drawing may. The next one has all of it again.
    let surface = stage.surface(&components, data);
    for _ in 0..3 {
        assert!(stage.render(&surface).is_ok());
    }
}

#[test]
fn a_long_path_or_a_long_key_of_a_key_hint_is_not_read_again_for_every_row() {
    let stage = Stage::new();
    // Each of so many columns has a list of its own over `/one`, with a hint for its one row.
    let with = |rows: usize, path: &str, one: Value| {
        let mut components = rows_of((
            "Column",
            json!({
                "children": { "componentId": "inner", "path": "/one" },
                "@metadata": { "extensions": { "dev_getforma_key": { "version": 1, "path": path } } },
            }),
        ));
        components.push(("inner", "Divider", json!({})));
        let mut data = so_many(rows);
        data["one"] = json!([one]);
        stage.surface(&components, data)
    };
    for surface in [
        with(400, &"a/".repeat(450_000), json!({})),
        with(4_990, "id", json!({ "id": "a".repeat(900_000) })),
    ] {
        let started = Instant::now();
        assert!(stage.render(&surface).is_ok());
        // A fraction of a second in an unoptimized build. Read for every row, each of them takes over half a minute there.
        assert!(started.elapsed() < SOON, "{:?}", started.elapsed());
    }
}

#[test]
fn a_label_counts_as_text_also_where_it_is_left_to_the_page() {
    let stage = Stage::new();
    // It is not ASCII, so the HTML has none of it, and no cap on the HTML sees it.
    let components = rows_of((
        "Divider",
        json!({ "@accessibility": { "label": { "@path": "/label" } } }),
    ));
    let with = |rows: usize| {
        let mut data = so_many(rows);
        data["label"] = json!("\u{e9}".repeat(400_000));
        stage.render(&stage.surface(&components, data))
    };
    // Ten million characters are 25 of them.
    let drawn = with(25).expect("25 rows");
    assert!(!tree_of(&drawn).contains("aria-label"));
    assert_eq!(with(26), Err(RenderError::TooLarge));
}

#[test]
fn each_row_that_a_key_is_looked_for_in_counts_as_a_value() {
    let stage = Stage::new();
    // The rules of the first list take most of the million values, and the second list has 9,000 rows.
    let rule =
        json!({ "condition": { "@call": "not", "args": { "value": false } }, "message": "Never." });
    let with = |hint: Value| {
        let mut list = json!({ "children": { "componentId": "row", "path": "/rows" } });
        if !hint.is_null() {
            list["@metadata"] = json!({ "extensions": { "dev_getforma_key": hint } });
        }
        let components = vec![
            ("root", "Column", json!({ "children": ["ruled", "list"] })),
            (
                "ruled",
                "List",
                json!({ "children": { "componentId": "box", "path": "/ruled" } }),
            ),
            (
                "box",
                "CheckBox",
                json!({ "label": "Agree", "value": true, "@checks": vec![rule.clone(); 1_000] }),
            ),
            ("list", "List", list),
            ("row", "Divider", json!({})),
        ];
        let mut data = so_many(9_000);
        data["ruled"] = json!(vec![0; 331]);
        stage.render(&stage.surface(&components, data))
    };
    assert!(with(Value::Null).is_ok());
    assert_eq!(
        with(json!({ "version": 1, "path": "id" })),
        Err(RenderError::TooLarge)
    );
}

#[test]
fn a_row_at_a_place_of_more_than_1_024_characters_refuses_the_surface() {
    let stage = Stage::new();
    // Written in two steps, because no single message brings data with so long a path.
    let with = |length: usize| {
        let (outer, inner) = ("n".repeat(400), "m".repeat(length));
        let list =
            json!({ "children": { "componentId": "row", "path": format!("/{outer}/{inner}") } });
        let components = [("root", "List", list), ("row", "Divider", json!({}))];
        let mut surface = stage.surface(&components, json!({}));
        let written = surface.data(&format!("/{outer}"), json!({ inner: [0] }));
        written.expect("data");
        stage.render(&surface)
    };
    assert_eq!(keys_of(&with(400).expect("a place of 804")).len(), 2);
    let refused = with(700);
    assert!(
        matches!(&refused, Err(RenderError::Surface(problems)) if problems[0].path.starts_with("/dataModel/")),
        "{refused:?}"
    );
}

/// So many components, one inside the other: tabs, whose view has a list and a part that comes and goes around its
/// child, which is as deep as a view of the Basic Catalog goes.
fn nested(levels: usize) -> Vec<(String, &'static str, Value)> {
    let id = |level: usize| {
        if level == 0 {
            "root".to_owned()
        } else {
            format!("level{level}")
        }
    };
    let mut components: Vec<_> = (0..levels - 1)
        .map(|level| {
            (
                id(level),
                "Tabs",
                json!({ "tabs": [{ "title": "Tab", "child": id(level + 1) }] }),
            )
        })
        .collect();
    components.push((id(levels - 1), "Text", json!({ "text": "The bottom" })));
    components
}

fn drawn(
    stage: &Stage,
    components: &[(String, &'static str, Value)],
) -> Result<String, RenderError> {
    let borrowed: Vec<_> = components
        .iter()
        .map(|(id, name, settings)| (id.as_str(), *name, settings.clone()))
        .collect();
    stage.render(&stage.surface(&borrowed, json!({})))
}

#[test]
fn a_surface_deeper_than_twelve_components_is_left_to_the_page() {
    let stage = Stage::new();
    let deepest = drawn(&stage, &nested(12)).expect("twelve levels");
    assert!(tree_of(&deepest).contains("The bottom"));
    assert_eq!(keys_of(&deepest).len(), 12);
    assert_eq!(drawn(&stage, &nested(13)), Err(RenderError::TooLarge));
    // The levels of the components count, and not how many there are: twelve beside each other are no deeper than two.
    let ids: Vec<String> = (0..12).map(|index| format!("text{index}")).collect();
    let mut wide = vec![("root".to_owned(), "Column", json!({ "children": ids }))];
    wide.extend(
        ids.iter()
            .map(|id| (id.clone(), "Text", json!({ "text": "x" }))),
    );
    assert!(drawn(&stage, &wide).is_ok());
}

#[test]
fn the_deepest_surface_is_drawn_on_the_smallest_stack_that_a_server_has() {
    // The main thread of a program on Windows has 1 MiB, and every other thread of a server has more. This build is
    // not optimized, and takes about 58 KiB for each of these levels: 700 KiB of it.
    let small = std::thread::Builder::new().stack_size(1024 * 1024);
    let handle = small.spawn(|| {
        let stage = Stage::new();
        drawn(&stage, &nested(12)).map(|html| tree_of(&html).contains("The bottom"))
    });
    assert_eq!(
        handle.expect("a thread").join().expect("no overflow"),
        Ok(true)
    );
}

#[test]
fn the_dearest_check_in_the_deepest_component_is_drawn_on_the_stack_of_a_worker() {
    // What nests by itself, each inside the one before: twelve components, twenty calls as JSON, a template of
    // eighty calls, and a pattern. An unoptimized build takes up to 1.4 MiB for all of it. A thread that a program
    // starts has 2 MiB, and so has a worker of tokio.
    let worker = std::thread::Builder::new().stack_size(2 * 1024 * 1024);
    let handle = worker.spawn(|| {
        let stage = Stage::new();
        // Groups alone, and groups that each stay a part of the pattern: the most that 256 characters hold.
        let groups = format!("{}a{}", "(".repeat(127), ")".repeat(127));
        let repeats = format!("{}a{}", "(".repeat(85), ")?".repeat(85));
        for pattern in [groups, repeats] {
            let call = format!("regex(value:'a',pattern:'{pattern}')");
            let template = format!("${{{}{call}{}}}", "not(value:".repeat(78), ")".repeat(78));
            let text = json!({ "@call": "formatString", "args": { "value": template } });
            let condition = (0..20).fold(
                text,
                |value, _| json!({ "@call": "not", "args": { "value": value } }),
            );
            let mut components = nested(12);
            components.pop();
            components.push((
                "level11".to_owned(),
                "TextField",
                json!({ "label": "The bottom", "value": "a", "@checks": [{ "condition": condition, "message": "Refused" }] }),
            ));
            let html = drawn(&stage, &components).expect("it is within every cap");
            let tree = tree_of(&html);
            assert!(tree.contains("The bottom"));
            // An even number of `not` around a match: nothing in it failed on the way down.
            assert!(!tree.contains("Refused"), "{tree}");
        }
    });
    handle.expect("a thread").join().expect("no overflow");
}
