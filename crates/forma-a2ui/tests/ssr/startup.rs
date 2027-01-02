//! What is refused before the server listens: a view that a server cannot draw as a page draws it.

use std::sync::Arc;

use forma_a2ui::ssr::{ViewError, Views};
use forma_a2ui::Catalog;
use forma_ir::parser::test_helpers::{
    build_ir_sections, build_island_table, build_slot_table, build_string_table, encode_close_tag,
    encode_open_tag,
};
use serde_json::{json, Value};

use crate::support::{basic_document, built, reports_document, root, Stage, BASIC, REPORTS};

/// A catalog with one component, which holds one child.
fn holder() -> Arc<Catalog> {
    let document = json!({
        "protocolVersion": "1.0",
        "catalogId": "https://example.com/catalogs/holder/v1/catalog.json",
        "components": { "Holder": {
            "type": "object",
            "properties": { "component": { "const": "Holder" }, "child": { "$ref": "common_types.json#/$defs/Child" } },
            "required": ["component", "child"]
        } }
    });
    Arc::new(Catalog::from_json(&document).expect("a catalog"))
}

/// A view of `Holder` that places its child inside these elements, the outermost first, so many times.
fn holder_view(around: &[&str], times: u16) -> Vec<u8> {
    let mut strings: Vec<&str> = around.to_vec();
    let (child, dom_id, file) = (strings.len(), strings.len() + 1, strings.len() + 2);
    strings.extend(["child", "domId", "Holder.tsx"]);
    let index = |at: usize| u32::try_from(at).expect("few strings");
    let mut opcodes = Vec::new();
    for tag in 0..around.len() {
        opcodes.extend(encode_open_tag(index(tag), &[]));
    }
    for marker in 0..times {
        // A text bound to slot 0, which is `child`.
        opcodes.push(5);
        opcodes.extend(0_u16.to_le_bytes());
        opcodes.extend(marker.to_le_bytes());
    }
    for tag in (0..around.len()).rev() {
        opcodes.extend(encode_close_tag(index(tag)));
    }
    // What the view declares: two texts, `child` and `domId`.
    let mut schema = vec![1, 0, 2, 0];
    for name in [child, dom_id] {
        schema.extend(index(name).to_le_bytes());
        schema.extend(index(file).to_le_bytes());
        schema.extend(1_u32.to_le_bytes());
        schema.extend(1_u32.to_le_bytes());
        schema.push(2);
    }
    let slots = [
        (0, index(child), 1, 0, &[][..]),
        (1, index(dom_id), 1, 0, &[][..]),
    ];
    build_ir_sections(&[
        (1, 1, &opcodes),
        (2, 1, &build_string_table(&strings)),
        (3, 1, &build_slot_table(&slots)),
        (4, 1, &build_island_table(&[])),
        (5, 1, &schema),
    ])
}

fn held(view: Vec<u8>) -> Result<Views, Vec<ViewError>> {
    Views::new(holder(), &json!({}), vec![("Holder".to_owned(), view)])
}

/// The one refusal of a catalog's views, as its sentence.
fn refusal(views: Result<Views, Vec<ViewError>>) -> String {
    let errors = views.expect_err("these views are refused");
    assert_eq!(errors.len(), 1, "{errors:#?}");
    errors[0].to_string()
}

#[test]
fn the_views_that_the_build_writes_pass_and_say_which_catalog_they_draw() {
    // A server makes them once and draws with them on every thread.
    fn shared<T: Send + Sync>() {}
    shared::<Views>();
    shared::<forma_a2ui::ssr::SurfaceHtml>();
    shared::<forma_a2ui::ssr::Page>();
    shared::<forma_a2ui::ssr::RenderError>();
    shared::<ViewError>();

    let stage = Stage::new();
    assert_eq!(stage.views[0].catalog_id(), BASIC);
    assert_eq!(stage.views[1].catalog_id(), REPORTS);
    assert!(held(holder_view(&["div"], 1)).is_ok());
    // A view may leave a child out.
    assert!(held(holder_view(&["div"], 0)).is_ok());
}

#[test]
fn a_view_with_a_child_position_that_the_parser_moves_is_refused_at_startup() {
    // Each row of the table in docs/design/agent-ui/SSR.md section 2: directly inside, and with a `span` between.
    for inside in ["p", "svg", "math", "table", "textarea", "title", "select"] {
        for around in [
            vec!["div", inside],
            vec!["div", inside, "span"],
            vec![inside, "span", "b"],
        ] {
            let says = refusal(held(holder_view(&around, 1)));
            let expected = format!("Holder: its view places \"child\" inside a {inside}, where a browser does not leave an element");
            assert_eq!(says, expected, "{around:?}");
        }
    }
    // And each element that ends the search, also with a `span` after it.
    let kept: [&[&str]; 17] = [
        &["p", "button"],
        &["p", "object"],
        &["p", "table", "td"],
        &["p", "table", "th"],
        &["p", "table", "caption"],
        &["p", "svg", "foreignObject"],
        &["p", "math", "mtext"],
        &["svg", "foreignObject"],
        &["svg", "desc"],
        &["svg", "title"],
        &["math", "mi"],
        &["math", "mo"],
        &["math", "mn"],
        &["math", "ms"],
        &["table", "tbody", "tr", "td"],
        &["table", "tr", "th"],
        &["table", "caption"],
    ];
    for around in kept {
        assert!(held(holder_view(around, 1)).is_ok(), "{around:?}");
        let mut further = around.to_vec();
        further.push("span");
        assert!(held(holder_view(&further, 1)).is_ok(), "{further:?}");
    }
    // What ends one search does not end another, and an `annotation-xml` may or may not be HTML.
    for (around, inside) in [
        (vec!["table", "p", "button"], "table"),
        (vec!["svg", "foreignObject", "p"], "p"),
        (vec!["math", "annotation-xml"], "math"),
        (vec!["math", "title"], "title"),
    ] {
        assert!(
            refusal(held(holder_view(&around, 1))).contains(&format!("inside a {inside},")),
            "{around:?}"
        );
    }
}

#[test]
fn a_view_that_places_one_child_twice_is_refused_at_startup() {
    let says = refusal(held(holder_view(&["div", "span"], 2)));
    assert_eq!(
        says,
        "Holder: its view places \"child\" twice, and a component stands in one place"
    );
}

#[test]
fn a_view_with_an_island_is_refused_at_startup() {
    // A page of the compiler's corpus with an island in it.
    let island = root().join("crates/forma-ir/tests/fixtures/js-emitter/barrel-exports.ir");
    let says = refusal(held(std::fs::read(island).expect("the corpus")));
    assert_eq!(
        says,
        "Holder: its view holds an island, which the renderer of a surface does not draw"
    );
}

#[test]
fn a_component_needs_its_view_and_a_view_its_component() {
    let (server, modules) = built(BASIC);
    let basic = || Arc::new(Catalog::from_json(&basic_document()).expect("a catalog"));
    let without = |name: &str| -> Vec<(String, Vec<u8>)> {
        modules
            .iter()
            .filter(|(known, _)| known != name)
            .cloned()
            .collect()
    };
    let text = modules
        .iter()
        .find(|(name, _)| name == "Text")
        .expect("the view of Text")
        .1
        .clone();

    let says = refusal(Views::new(basic(), &server, without("Slider")));
    assert_eq!(
        says,
        "Slider: has no view, and the notes for the server do not say that it is browserOnly"
    );
    // The notes may leave it to the page. Then it has no view.
    let mut notes = server.clone();
    notes["Slider"] = json!({ "browserOnly": true });
    assert!(Views::new(basic(), &notes, without("Slider")).is_ok());
    let says = refusal(Views::new(basic(), &notes, modules.clone()));
    assert_eq!(
        says,
        "Slider: has a view, and the notes for the server say that it is browserOnly"
    );

    let mut more = modules.clone();
    more.push(("Gauge".to_owned(), text.clone()));
    assert_eq!(
        refusal(Views::new(basic(), &server, more)),
        "Gauge: has a view and is no component of the catalog"
    );
    let mut twice = modules.clone();
    twice.push(("Text".to_owned(), text.clone()));
    assert_eq!(
        refusal(Views::new(basic(), &server, twice)),
        "Text: has two views"
    );

    // A view that is cut short, or is no module at all, is no view.
    for broken in [
        text[..text.len() - 1].to_vec(),
        b"<div></div>".to_vec(),
        Vec::new(),
    ] {
        let mut changed = without("Text");
        changed.push(("Text".to_owned(), broken));
        let says = refusal(Views::new(basic(), &server, changed));
        assert!(
            says.starts_with("Text: its view cannot be read. "),
            "{says}"
        );
    }
    // Every refusal is told at once, each with its component.
    let errors = Views::new(basic(), &server, Vec::new()).expect_err("no views");
    assert_eq!(errors.len(), 18);
}

#[test]
fn a_view_that_was_built_for_another_document_is_refused_at_startup() {
    let (server, modules) = built(BASIC);
    let with = |change: &dyn Fn(&mut Value), notes: &Value| {
        let mut document = basic_document();
        change(&mut document);
        let catalog = Arc::new(Catalog::from_json(&document).expect("a catalog"));
        refusal(Views::new(catalog, notes, modules.clone()))
    };
    // A setting that the view was built without, one that it reads and the document has no more, and another type.
    let added = with(
        &|document| {
            document["components"]["Text"]["properties"]["tone"] = json!({ "type": "string" })
        },
        &server,
    );
    assert_eq!(
        added,
        "Text: its view was built without \"tone\", which the document or the notes have"
    );
    let gone = with(
        &|document| {
            document["components"]["Text"]["properties"]
                .as_object_mut()
                .expect("properties")
                .remove("variant");
        },
        &server,
    );
    assert_eq!(gone, "Text: its view reads \"variant\", which is no setting of the document and no state or derived value of the notes");
    let other = with(
        &|document| {
            document["components"]["Slider"]["allOf"][1]["properties"]["max"] =
                json!({ "type": "string" })
        },
        &server,
    );
    assert_eq!(
        other,
        "Slider: its view was built for another type of \"max\" than the document declares"
    );
    let choice = with(
        &|document| {
            document["components"]["Divider"]["properties"]["axis"]["enum"] =
                json!(["horizontal", "diagonal"])
        },
        &server,
    );
    assert_eq!(
        choice,
        "Divider: its view was built for another type of \"axis\" than the document declares"
    );
    let field = with(
        &|document| {
            document["components"]["Tabs"]["properties"]["tabs"]["items"]["properties"]["icon"] =
                json!({ "type": "string" })
        },
        &server,
    );
    assert_eq!(
        field,
        "Tabs: its view was built for another type of \"tabs\" than the document declares"
    );

    // The notes are a part of it: a state, a derived value, and the key of a list.
    let mut notes = server.clone();
    notes["Modal"]["state"]
        .as_object_mut()
        .expect("states")
        .remove("open");
    assert!(
        with(&|_| {}, &notes).starts_with("Modal: its view reads \"open\", which is no setting")
    );
    let mut notes = server.clone();
    notes["Tabs"]["keys"] = json!({});
    assert_eq!(
        with(&|_| {}, &notes),
        "Tabs: \"tabs\" is a list of objects, and the notes for the server name no key for it"
    );
    let mut notes = server.clone();
    notes["Text"] = json!({ "state": { "seen": false } });
    assert_eq!(
        with(&|_| {}, &notes),
        "Text: its view was built without \"seen\", which the document or the notes have"
    );
}

#[test]
fn a_setting_that_can_hold_any_value_needs_a_component_that_the_page_draws() {
    let (server, mut modules) = built(REPORTS);
    let reports = || Arc::new(Catalog::from_json(&reports_document()).expect("a catalog"));
    // `Trend` takes any JSON as its points, and the build left it to the page.
    assert_eq!(server["Trend"], json!({ "browserOnly": true }));
    assert!(Views::new(reports(), &server, modules.clone()).is_ok());
    // With a view it would have to be drawn here, and no view can draw any value.
    let mut notes = server.clone();
    notes["Trend"] = json!({});
    let table = modules[0].1.clone();
    modules.push(("Trend".to_owned(), table));
    let says = refusal(Views::new(reports(), &notes, modules));
    assert_eq!(
        says,
        "Trend: \"points\" can hold any value or one of several shapes, so a view cannot draw it"
    );
}

#[test]
fn a_note_on_a_missing_value_that_no_check_can_say_is_refused_at_startup() {
    let refused = |component: &str, value: &str, setting: Value| {
        let mut document = basic_document();
        if setting == "range" {
            // No component of the Basic Catalog has checks and an object.
            document["components"][component]["properties"]["range"] =
                json!({ "type": "object", "properties": { "length": { "type": "number" } } });
        }
        let catalog = Arc::new(Catalog::from_json(&document).expect("a catalog"));
        let (mut notes, modules) = built(catalog.id());
        notes[component]["derive"][value] = json!({ "inPage": { "missing": setting } });
        refusal(Views::new(catalog, &notes, modules))
    };
    let needs = "That takes a component with checks, a setting of it that holds a value and is no object, and no row of a list";
    assert_eq!(
        refused("TextField", "quiet", json!("valeu")),
        format!("TextField: the notes say that \"quiet\" is what a check says while \"valeu\" is missing. {needs}")
    );
    // A picture takes no checks, a row has none of its own, and a list is no name.
    for (component, value, setting) in [
        ("Image", "alt", json!("url")),
        ("ChoicePicker", "options.hidden", json!("value")),
        ("TextField", "quiet", json!(["value"])),
        // A state is no setting: no agent gives it.
        ("TextField", "quiet", json!("stage")),
        // Nobody could say when an object holds nothing.
        ("Slider", "quiet", json!("range")),
    ] {
        let said = refused(component, value, setting);
        assert!(
            said.contains(&format!("{value:?} is what a check says")) && said.ends_with(needs),
            "{said}"
        );
    }
}
