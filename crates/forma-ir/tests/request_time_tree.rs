//! Components that a caller arranges while it answers a request (FORMA-509),
//! and the pages that must not change because of them.
//!
//! The components are compiled by the TypeScript compiler from
//! `fixtures/request-time-tree/views.tsx`. A module that no compiler would
//! write is built by hand, where the walker has to refuse it.
#![allow(missing_docs)]

use forma_ir::fault_injection::FAULT_TRIGGER;
use forma_ir::parser::test_helpers::{
    build_declared_fixture, build_minimal_ir, encode_close_tag, encode_open_tag, encode_text,
};
use forma_ir::props::BoundProps;
use forma_ir::{
    elements, escape_attribute, escape_text, text_slots, walk_children, walk_to_html,
    walk_to_html_counted, ArrangementLimits, ChildPosition, Children, Component, IrError, IrModule,
    ListKeyReason, MarkupPiece, SlotData, SlotSource, SlotType, SlotValue, WalkFailure, WalkLimits,
    WalkOutput,
};
use std::fmt::Write as _;
use std::fs;
use std::panic::{catch_unwind, AssertUnwindSafe};
use std::path::{Path, PathBuf};
use std::sync::Arc;

#[path = "../examples/request_time_tree/arrange.rs"]
mod arrange;

#[path = "../benches/fixtures/grand-prix/props.rs"]
mod grand_prix;

fn fixtures() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR")).join("tests/fixtures")
}

/// A committed text, with the line ends of any checkout.
fn golden(path: &Path) -> Option<String> {
    fs::read_to_string(path)
        .ok()
        .map(|text| text.replace("\r\n", "\n"))
}

/// Every slot a handler fills, with a value of its declared type. A list
/// gets two rows.
fn filled(module: &IrModule) -> SlotData {
    let mut slots = SlotData::new_from_defaults(&module.slots);
    for entry in module.slots.entries() {
        if entry.source != SlotSource::Server {
            continue;
        }
        let id = entry.slot_id;
        let value = match entry.type_hint {
            SlotType::Text => SlotValue::Text(format!("<slot {id}> & \"text\"")),
            SlotType::Bool => SlotValue::Bool(true),
            SlotType::Number => SlotValue::Number(f64::from(id) + 0.5),
            SlotType::Array => SlotValue::array(vec![
                SlotValue::object(vec![("id".to_string(), SlotValue::Number(1.0))]),
                SlotValue::object(vec![("id".to_string(), SlotValue::Text("b".to_string()))]),
            ]),
            SlotType::Object => {
                SlotValue::object(vec![("id".to_string(), SlotValue::Number(f64::from(id)))])
            }
        };
        slots.set(id, value);
    }
    slots
}

/// What the page entry points give for one module and one set of values:
/// the HTML, the island state and the counts, or the refusal.
fn page(out: &mut String, label: &str, module: &IrModule, slots: &SlotData) {
    let plain = walk_to_html(module, slots);
    let _ = writeln!(out, "## {label}");
    match walk_to_html_counted(module, slots, WalkLimits::default()) {
        Ok(output) => {
            assert_eq!(
                plain.as_deref(),
                Ok(output.html.as_str()),
                "{label}: the two page entry points differ"
            );
            let _ = writeln!(out, "{}", output.html);
            let _ = writeln!(out, "state {}", output.island_state.as_json());
            let _ = writeln!(
                out,
                "nodes {} bytes {} rows {}",
                output.counts.nodes, output.counts.bytes, output.counts.list_iterations
            );
        }
        Err(failure) => {
            assert_eq!(
                plain,
                Err(failure.error.clone()),
                "{label}: the two page entry points differ"
            );
            let _ = writeln!(out, "refused: {failure}");
        }
    }
}

/// Every module the TypeScript compiler emitted for the crate's corpus, and
/// the benchmark's dashboard with 25 rows, through the page entry points.
fn existing_pages() -> String {
    let mut out = String::new();
    let corpus = fixtures().join("js-emitter");
    let mut cases: Vec<PathBuf> = fs::read_dir(&corpus)
        .expect("the compiler's corpus")
        .map(|entry| entry.expect("a corpus entry").path())
        .filter(|path| path.extension().is_some_and(|extension| extension == "ir"))
        .collect();
    cases.sort();
    assert!(cases.len() >= 14, "the corpus has {} modules", cases.len());
    for path in &cases {
        let name = path
            .file_stem()
            .and_then(|name| name.to_str())
            .expect("a case name");
        let module = IrModule::parse(&fs::read(path).expect("a module")).expect("valid FMIR");
        page(
            &mut out,
            &format!("{name}, defaults"),
            &module,
            &SlotData::new_from_defaults(&module.slots),
        );
        page(
            &mut out,
            &format!("{name}, filled"),
            &module,
            &filled(&module),
        );
    }

    let module = Arc::new(
        IrModule::parse(include_bytes!("../benches/fixtures/grand-prix/page.ir"))
            .expect("the dashboard"),
    );
    let binding = BoundProps::<grand_prix::Props>::bind(module.clone(), "/ssr").expect("its props");
    let encoded = binding.encode(&grand_prix::build(25)).expect("typed props");
    let slots = SlotData::from_json(&encoded.to_string(), &module).expect("slots");
    page(&mut out, "the dashboard, 25 rows", &module, &slots);
    out
}

/// The file was written from the walker as it was before it learned to draw
/// an arrangement. `UPDATE_GOLDEN=1` writes it again, which is right only
/// when a page is meant to change.
#[test]
fn existing_pages_render_byte_for_byte_as_before() {
    let path = fixtures().join("request-time-tree/existing-pages.txt");
    let rendered = existing_pages();
    if std::env::var_os("UPDATE_GOLDEN").is_some() {
        fs::write(&path, &rendered).expect("the golden file");
        return;
    }
    let expected = golden(&path).expect("tests/fixtures/request-time-tree/existing-pages.txt");
    assert!(
        expected.contains("<!--f:l") && expected.contains("data-forma-key=\""),
        "the pages hold keyed lists"
    );
    assert!(
        expected.contains("<!--f:t") && expected.contains("<!--f:s"),
        "and bound texts and conditionals"
    );
    assert!(
        rendered == expected,
        "a page no longer renders as it did.\nexpected:\n{expected}\nrendered:\n{rendered}"
    );
}

// ---------------------------------------------------------------------------
// The components, and what the tests arrange with them
// ---------------------------------------------------------------------------

/// A slot and an island as the fixture encoders take them: the slot's id,
/// name, type and source; the island's id, trigger, name, offset and inputs.
type Slot<'a> = (u16, u32, u8, u8, &'a [u8]);
type Island<'a> = (u16, u8, u8, u32, u32, &'a [u16]);

fn tree() -> PathBuf {
    fixtures().join("request-time-tree")
}

/// A component of `views.tsx`, as `emit.mjs` compiled it.
fn view(name: &str) -> IrModule {
    let bytes = fs::read(tree().join(format!("{name}.ir"))).expect("a compiled component");
    IrModule::parse(&bytes).expect("valid FMIR")
}

fn slot(module: &IrModule, name: &str) -> u16 {
    module.slot_id_by_name(name).expect("a declared slot")
}

/// The module's defaults, with these values by name.
fn values(module: &IrModule, named: &[(&str, SlotValue)]) -> SlotData {
    let mut slots = SlotData::new_from_defaults(&module.slots);
    for (name, value) in named {
        slots.set(slot(module, name), value.clone());
    }
    slots
}

fn text(value: &str) -> SlotValue {
    SlotValue::Text(value.to_string())
}

/// A label that says `words`.
fn label<'a>(module: &'a IrModule, key: &'a str, words: &str) -> Component<'a> {
    Component::new(module, values(module, &[("text", text(words))]), key)
}

/// For a component that has no child position.
fn nothing(_: ChildPosition<'_>, _: &mut Children<'_>) -> Result<(), IrError> {
    Ok(())
}

/// The surface of `surface.json`: a card, a column in it, and in the column a
/// label, a list of two rows from a template, each with two labels, and a
/// list with no row.
fn surface(limits: ArrangementLimits) -> Result<WalkOutput, WalkFailure> {
    let arrangement = serde_json::from_str(
        &fs::read_to_string(tree().join("surface.json")).expect("the surface"),
    )
    .expect("JSON");
    let views = arrange::load_views(&arrangement, &tree()).expect("its views");
    arrange::render(&arrangement, &views, limits)
}

/// `depth` cards, one inside the other, around one label.
fn cards(
    card: &IrModule,
    leaf: &IrModule,
    depth: usize,
    into: &mut Children<'_>,
) -> Result<(), IrError> {
    if depth == 0 {
        return into.component(label(leaf, "leaf", "deep"), &mut nothing);
    }
    let child = [slot(card, "child")];
    let mut outer = Component::new(card, SlotData::new_from_defaults(&card.slots), "card");
    outer.child_slots = &child;
    into.component(outer, &mut |_, children| {
        cards(card, leaf, depth - 1, children)
    })
}

/// One row of the tabs component: its key and title, whether its panel is
/// open, and what the caller put where the row's child stands.
fn tab(key: &str, open: bool, child: &str) -> SlotValue {
    SlotValue::object(vec![
        ("key".to_string(), text(key)),
        ("title".to_string(), text(&key.to_uppercase())),
        ("open".to_string(), SlotValue::Bool(open)),
        ("child".to_string(), text(child)),
    ])
}

/// The slot of the `child` of each row of `tabs`.
fn panel_slot(tabs: &IrModule) -> u16 {
    let places = text_slots(tabs).expect("a readable module");
    let place = places
        .iter()
        .find(|place| place.source == ["tabs", "child"])
        .expect("the row's child is written");
    place.slot_id
}

/// `depth` tabs components, each in the open panel of the one around it.
fn tabs_in_tabs(tabs: &IrModule, depth: usize, into: &mut Children<'_>) -> Result<(), IrError> {
    if depth == 0 {
        return Ok(());
    }
    let panel = [panel_slot(tabs)];
    let rows = SlotValue::array(vec![tab("a", true, "inner"), tab("b", false, "none")]);
    let mut outer = Component::new(tabs, values(tabs, &[("tabs", rows)]), "tabs");
    outer.child_slots = &panel;
    into.component(outer, &mut |position, children| match position.value {
        SlotValue::Text(child) if child == "inner" => tabs_in_tabs(tabs, depth - 1, children),
        _ => Ok(()),
    })
}

fn refused(result: Result<WalkOutput, WalkFailure>) -> IrError {
    result.expect_err("the arrangement is refused").error
}

fn child_refusal(row: usize, reason: ListKeyReason) -> IrError {
    IrError::InvalidChild {
        row,
        reason: Box::new(reason),
    }
}

// ---------------------------------------------------------------------------
// What is written
// ---------------------------------------------------------------------------

#[test]
fn a_caller_whose_page_makes_the_text_nodes_gets_nothing_in_the_place_of_an_empty_text() {
    let view = view("label");
    let html = |holds: bool, words: &str| {
        let walked = walk_children(ArrangementLimits::default(), |children| {
            let mut component = label(&view, "a", words);
            component.holds_empty_texts = holds;
            children.component(component, &mut nothing)
        });
        walked.expect("it renders").html
    };
    assert!(html(true, "").contains("<!--f:t0-->\u{200B}<!--/f:t0-->"));
    assert!(html(false, "").contains("<!--f:t0--><!--/f:t0-->"));
    // A text of that one character is a text.
    assert_eq!(html(false, "\u{200B}"), html(true, ""));
    assert_eq!(html(false, "Milk"), html(true, "Milk"));
}

/// Counts the warnings of the thread that it is set for.
#[cfg(feature = "tracing")]
#[derive(Default)]
struct Warnings(std::sync::atomic::AtomicUsize);

#[cfg(feature = "tracing")]
impl tracing::Subscriber for Warnings {
    fn enabled(&self, metadata: &tracing::Metadata<'_>) -> bool {
        *metadata.level() == tracing::Level::WARN
    }
    fn new_span(&self, _: &tracing::span::Attributes<'_>) -> tracing::span::Id {
        tracing::span::Id::from_u64(1)
    }
    fn record(&self, _: &tracing::span::Id, _: &tracing::span::Record<'_>) {}
    fn record_follows_from(&self, _: &tracing::span::Id, _: &tracing::span::Id) {}
    fn event(&self, _: &tracing::Event<'_>) {
        self.0.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
    }
    fn enter(&self, _: &tracing::span::Id) {}
    fn exit(&self, _: &tracing::span::Id) {}
}

#[cfg(feature = "tracing")]
#[test]
fn a_setting_that_nobody_sent_is_no_bug_of_a_handler_and_a_slot_that_a_page_lacks_may_be_one() {
    let view = view("label");
    let empty = || SlotData::new_from_defaults(&view.slots);
    let warnings = |walk: &dyn Fn()| {
        let seen = Arc::new(Warnings::default());
        tracing::subscriber::with_default(Arc::clone(&seen), walk);
        seen.0.load(std::sync::atomic::Ordering::Relaxed)
    };
    let page = warnings(&|| {
        walk_to_html(&view, &empty()).expect("it renders");
    });
    assert!(page > 0, "a page says that its slot has no value");
    let arranged = warnings(&|| {
        let walked = walk_children(ArrangementLimits::default(), |children| {
            children.component(Component::new(&view, empty(), "a"), &mut nothing)
        });
        walked.expect("it renders");
    });
    assert_eq!(arranged, 0);
}

#[test]
fn a_nested_surface_with_a_list_renders_with_adoption_markers() {
    let output = surface(ArrangementLimits::default()).expect("the surface renders");
    // Each child position is a keyed list: the same marker pair everywhere,
    // and a key on the one element of each component in it, with what the
    // caller added after it. A bound text keeps its own markers, and an empty
    // one its holder.
    let expected = concat!(
        "<!--f:l0-->",
        r#"<div class="card" data-forma-key="Card:root" data-id="root"><!--f:l0-->"#,
        r#"<div class="column" data-forma-key="Column:main" data-id="main" data-align="start"><!--f:l0-->"#,
        r#"<span class="label" data-forma-key="Label:title" data-id="title"><!--f:t0-->Orders &lt;today&gt; &amp; "open"<!--/f:t0--></span>"#,
        r#"<div class="list" data-forma-key="List:orders" data-id="orders"><!--f:l0-->"#,
        r#"<div class="row" data-forma-key="Row:order:/orders/0" data-id="order"><!--f:l0-->"#,
        r#"<span class="label" data-forma-key="Label:name:/orders/0" data-id="name"><!--f:t0-->Milk<!--/f:t0--></span>"#,
        r#"<span class="label" data-forma-key="Label:count:/orders/0" data-id="count"><!--f:t0-->2<!--/f:t0--></span>"#,
        "<!--/f:l0--></div>",
        r#"<div class="row" data-forma-key="Row:order:/orders/=a&quot;b" data-id="order"><!--f:l0-->"#,
        r#"<span class="label" data-forma-key="Label:name:/orders/=a&quot;b" data-id="name"><!--f:t0-->"#,
        "\u{200B}<!--/f:t0--></span>",
        r#"<span class="label" data-forma-key="Label:count:/orders/=a&quot;b" data-id="count"><!--f:t0-->1.5<!--/f:t0--></span>"#,
        "<!--/f:l0--></div>",
        "<!--/f:l0--></div>",
        r#"<div class="list" data-forma-key="List:none"><!--f:l0--><!--/f:l0--></div>"#,
        "<!--/f:l0--></div>",
        "<!--/f:l0--></div>",
        "<!--/f:l0-->",
    );
    assert_eq!(output.html, expected);
    // No slot that is a child position was written as a text.
    assert_eq!(output.html.matches("<!--f:t").count(), 5);
    assert_eq!(output.html.matches("<!--f:l0-->").count(), 7);
    assert_eq!(output.html.matches("<!--/f:l0-->").count(), 7);
    // Eleven components are eleven rows and eleven elements, and five of
    // them hold a text.
    assert_eq!(output.counts.list_iterations, 11);
    assert_eq!(output.counts.nodes, 16);
    assert_eq!(output.counts.bytes, expected.len());
    assert!(output.island_state.is_empty());
}

#[test]
fn a_component_is_written_as_the_page_of_its_module_with_the_key_on_its_root() {
    let tabs = SlotValue::array(vec![tab("a", true, "<i>one</i>"), tab("b", false, "two")]);
    let cases: [(&str, Vec<(&str, SlotValue)>); 9] = [
        ("card", vec![("child", text("<!--f:l0-->"))]),
        (
            "column",
            vec![("children", text("a")), ("align", text("end"))],
        ),
        ("list", vec![("children", SlotValue::Null)]),
        ("row", vec![("children", SlotValue::Number(1.5))]),
        ("label", vec![("text", text("x < y"))]),
        ("tabs", vec![("tabs", tabs)]),
        (
            "field",
            vec![("label", text("Name")), ("value", text("\"Ada\""))],
        ),
        ("note", vec![("child", text("\nline"))]),
        ("panel", vec![("open", SlotValue::Bool(true))]),
    ];
    for (name, named) in cases {
        let module = view(name);
        let slots = values(&module, &named);
        let page = walk_to_html_counted(&module, &slots, WalkLimits::default()).expect("a page");
        // No slot is named as a child position, so each is a text, as on a page.
        let output = walk_children(ArrangementLimits::default(), |root| {
            root.component(Component::new(&module, slots.clone(), "k&1"), &mut nothing)
        })
        .expect("a component");
        let keyed = output.html.replacen(" data-forma-key=\"k&amp;1\"", "", 1);
        assert_ne!(keyed, output.html, "{name}: the root has the key");
        assert_eq!(
            keyed,
            format!("<!--f:l0-->{}<!--/f:l0-->", page.html),
            "{name}"
        );
        assert_eq!(output.counts.nodes, page.counts.nodes, "{name}");
        assert_eq!(
            output.counts.list_iterations,
            page.counts.list_iterations + 1,
            "{name}"
        );
    }
}

#[test]
fn a_child_position_in_a_row_of_the_components_own_list_is_asked_for_with_the_rows_value() {
    let (tabs, leaf) = (view("tabs"), view("label"));
    let panel = [panel_slot(&tabs)];
    let rows = SlotValue::array(vec![
        tab("a", true, "first"),
        tab("b", false, "second"),
        tab("c", true, "third"),
    ]);
    let mut asked = Vec::new();
    let output = walk_children(ArrangementLimits::default(), |root| {
        let mut outer = Component::new(&tabs, values(&tabs, &[("tabs", rows)]), "Tabs:t");
        outer.child_slots = &panel;
        outer.attributes = &[("data-id", "t")];
        outer.marked = Some(("data-control", &[("aria-label", "Sections")]));
        root.component(outer, &mut |position, children| {
            let SlotValue::Text(child) = position.value else {
                panic!("the row's field is handed over as it is");
            };
            asked.push((position.slot_id, child.clone()));
            children.component(label(&leaf, "Label:x", child), &mut nothing)
        })
    })
    .expect("the tabs render");
    // Only an open panel is in the tree, so only its position is reached.
    assert_eq!(
        asked,
        [
            (panel[0], "first".to_string()),
            (panel[0], "third".to_string())
        ]
    );
    // The component's own rows keep the keys of their list. What the caller
    // added is on the root, and on the element with the mark, once.
    let panel_of = |key: &str, child: &str| {
        format!(
            concat!(
                r#"<div data-forma-key="{}"><!--f:s{}--><div role="tabpanel"><!--f:l0-->"#,
                r#"<span class="label" data-forma-key="Label:x"><!--f:t0-->{}<!--/f:t0--></span>"#,
                r#"<!--/f:l0--></div><!--/f:s{}--></div>"#
            ),
            key, SHOW, child, SHOW
        )
    };
    let tab_of = |key: &str| {
        format!(
            r#"<button type="button" role="tab" data-forma-key="{key}"><!--f:t0-->{}<!--/f:t0--></button>"#,
            key.to_uppercase()
        )
    };
    let expected = [
        r#"<!--f:l0--><div class="tabs" data-forma-key="Tabs:t" data-id="t">"#.to_string(),
        r#"<div role="tablist" data-control aria-label="Sections"><!--f:l0-->"#.to_string(),
        tab_of("a"),
        tab_of("b"),
        tab_of("c"),
        "<!--/f:l0--></div><!--f:l0-->".to_string(),
        panel_of("a", "first"),
        format!(r#"<div data-forma-key="b"><!--f:s{SHOW}--><!--/f:s{SHOW}--></div>"#),
        panel_of("c", "third"),
        "<!--/f:l0--></div><!--/f:l0-->".to_string(),
    ]
    .concat();
    assert_eq!(output.html, expected);
    assert_eq!(output.html.matches("aria-label").count(), 1);
    assert_eq!(output.html.matches("data-id").count(), 1);
}

#[test]
fn each_branch_of_a_conditional_asks_for_its_own_child_and_a_constant_keeps_its_place() {
    let (panel, leaf) = (view("panel"), view("label"));
    let positions = [slot(&panel, "child"), slot(&panel, "empty")];
    let mut asked = Vec::new();
    let output = walk_children(ArrangementLimits::default(), |root| {
        for (key, open) in [("shown", true), ("bare", false)] {
            // No title is set, so the default that the view gives stands
            // there: a constant of the module, which no request brings.
            let slots = values(
                &panel,
                &[
                    ("open", SlotValue::Bool(open)),
                    ("child", text("id of the child")),
                    ("empty", text("id of the other")),
                ],
            );
            let mut outer = Component::new(&panel, slots, key);
            outer.child_slots = &positions;
            root.component(outer, &mut |position, children| {
                let SlotValue::Text(held) = position.value else {
                    panic!("what the slot holds is handed over as it is");
                };
                asked.push((position.slot_id, held.clone()));
                children.component(label(&leaf, "k", "x"), &mut nothing)
            })?;
        }
        Ok(())
    })
    .expect("both panels render");
    assert_eq!(
        asked,
        [
            (positions[0], "id of the child".to_string()),
            (positions[1], "id of the other".to_string()),
        ]
    );
    let panel_of = |key: &str, class: &str| {
        format!(
            concat!(
                r#"<section class="panel" data-forma-key="{}"><h2><!--f:t0-->Untitled<!--/f:t0--></h2>"#,
                r#"<!--f:s0--><div class="{}"><!--f:l0-->"#,
                r#"<span class="label" data-forma-key="k"><!--f:t0-->x<!--/f:t0--></span>"#,
                "<!--/f:l0--></div><!--/f:s0--></section>"
            ),
            key, class
        )
    };
    assert_eq!(
        output.html,
        format!(
            "<!--f:l0-->{}{}<!--/f:l0-->",
            panel_of("shown", "body"),
            panel_of("bare", "empty")
        )
    );
}

#[test]
fn a_child_slot_is_no_text_and_an_attribute_bound_to_it_still_has_its_value() {
    // `<div title={c}>{c}</div>`
    let ops = [
        encode_open_tag(0, &[]),
        vec![6, 1, 0, 0, 0, 0, 0],
        vec![5, 0, 0, 0, 0],
        encode_close_tag(0),
    ]
    .concat();
    let module = IrModule::parse(&build_minimal_ir(
        &["div", "title", "c"],
        &[(0, 2, 1, 0, &[])],
        &ops,
        &[],
    ))
    .expect("a module");
    let output = walk_children(ArrangementLimits::default(), |root| {
        let mut slots = SlotData::new(1);
        slots.set(0, text("\"held\" <b>"));
        let mut outer = Component::new(&module, slots, "a");
        outer.child_slots = &[0];
        root.component(outer, &mut nothing)
    })
    .expect("it renders");
    assert_eq!(
        output.html,
        concat!(
            r#"<!--f:l0--><div data-forma-key="a" title="&quot;held&quot; &lt;b&gt;">"#,
            "<!--f:l0--><!--/f:l0--></div><!--/f:l0-->"
        )
    );
}

/// A label whose text the caller has read into these pieces.
fn read_label(
    pieces: &[MarkupPiece<'_>],
    limits: ArrangementLimits,
) -> Result<WalkOutput, WalkFailure> {
    let view = view("label");
    let written = [(slot(&view, "text"), pieces)];
    walk_children(limits, |children| {
        let mut component = label(&view, "a", "## not <written>");
        component.written = &written;
        children.component(component, &mut nothing)
    })
}

fn open(tag: &str) -> MarkupPiece<'_> {
    MarkupPiece::Open {
        tag,
        attributes: &[],
    }
}

#[test]
fn a_slot_that_the_caller_read_into_elements_writes_those_and_no_marker() {
    let pieces = [
        open("h2"),
        MarkupPiece::Text("A <b> & \"c\"\r\n\u{0}"),
        MarkupPiece::Close,
        MarkupPiece::Open {
            tag: "ol",
            attributes: &[("start", "3"), ("onclick", "x()"), ("data-a", "\"<&")],
        },
        open("li"),
        MarkupPiece::Text("one "),
        open("em"),
        MarkupPiece::Text(""),
        MarkupPiece::Text("two"),
        MarkupPiece::Close,
        MarkupPiece::Close,
        MarkupPiece::Close,
        MarkupPiece::Text("tail"),
    ];
    let output = read_label(&pieces, ArrangementLimits::default()).expect("it renders");
    assert_eq!(
        output.html,
        concat!(
            r#"<!--f:l0--><span class="label" data-forma-key="a">"#,
            "<h2>A &lt;b&gt; &amp; \"c\"\n\u{fffd}</h2>",
            r#"<ol start="3" data-a="&quot;&lt;&amp;"><li>one <em>two</em></li></ol>tail"#,
            "</span><!--/f:l0-->"
        )
    );
    // What the slot holds is not written, and neither is a marker of a text.
    assert!(!output.html.contains("not") && !output.html.contains("f:t"));
    // The span, four elements and four texts that hold something.
    assert_eq!(output.counts.nodes, 9);

    // Without pieces for it, the same slot is the text between its markers.
    let plain = read_label(&[], ArrangementLimits::default());
    let view = view("label");
    let as_text = walk_children(ArrangementLimits::default(), |children| {
        children.component(label(&view, "a", "## not <written>"), &mut nothing)
    });
    assert!(as_text
        .expect("it renders")
        .html
        .contains("<!--f:t0-->## not &lt;written&gt;<!--/f:t0-->"));
    // An empty list of pieces is the slot read into nothing.
    assert_eq!(
        plain.expect("it renders").html,
        r#"<!--f:l0--><span class="label" data-forma-key="a"></span><!--/f:l0-->"#
    );
}

#[test]
fn a_line_feed_that_begins_a_pre_is_written_twice_for_the_parser() {
    let pieces = [
        open("pre"),
        MarkupPiece::Text("\nx"),
        MarkupPiece::Close,
        open("pre"),
        open("code"),
        MarkupPiece::Text("\ny"),
        MarkupPiece::Close,
        MarkupPiece::Close,
    ];
    let output = read_label(&pieces, ArrangementLimits::default()).expect("it renders");
    assert!(
        output
            .html
            .contains("<pre>\n\nx</pre><pre><code>\ny</code></pre>"),
        "{}",
        output.html
    );
    // A carriage return is a line feed there too.
    let pieces = [open("pre"), MarkupPiece::Text("\r\nx"), MarkupPiece::Close];
    let output = read_label(&pieces, ArrangementLimits::default()).expect("it renders");
    assert!(output.html.contains("<pre>\n\nx</pre>"), "{}", output.html);
}

#[test]
fn pieces_that_are_no_text_of_markdown_or_do_not_close_are_refused() {
    let text = slot(&view("label"), "text");
    // Every element that runs a script, loads something, is void or reads its content as text.
    for tag in [
        "script",
        "style",
        "img",
        "a",
        "iframe",
        "textarea",
        "title",
        "svg",
        "div",
        "span",
        "br",
        "H2",
        "h7",
        "p onclick=x",
        "",
    ] {
        let pieces = [open(tag), MarkupPiece::Close];
        assert_eq!(
            refused(read_label(&pieces, ArrangementLimits::default())),
            IrError::InvalidName(tag.to_string()),
            "{tag}"
        );
    }
    for tag in MarkupPiece::ELEMENTS {
        let pieces = [open(tag), MarkupPiece::Text("x"), MarkupPiece::Close];
        let output = read_label(&pieces, ArrangementLimits::default()).expect("it renders");
        assert!(output.html.contains(&format!("<{tag}>x</{tag}>")), "{tag}");
    }
    let unbalanced: [&[MarkupPiece<'_>]; 3] = [
        &[MarkupPiece::Close],
        &[open("p")],
        &[open("ul"), open("li"), MarkupPiece::Close],
    ];
    for pieces in unbalanced {
        assert_eq!(
            refused(read_label(pieces, ArrangementLimits::default())),
            IrError::InvalidChildPosition { slot_id: text }
        );
    }

    // Where the parser reads text and not markup: `<label class="note"><textarea>{c}</textarea></label>`.
    let note = view("note");
    let child = slot(&note, "child");
    let pieces = [open("p"), MarkupPiece::Close];
    let written = [(child, &pieces[..])];
    let result = walk_children(ArrangementLimits::default(), |root| {
        let mut outer = Component::new(&note, SlotData::new_from_defaults(&note.slots), "note");
        outer.written = &written;
        root.component(outer, &mut nothing)
    });
    assert_eq!(
        refused(result),
        IrError::InvalidChildPosition { slot_id: child }
    );
}

#[test]
fn the_pieces_of_a_slot_count_as_nodes_and_as_bytes_of_the_arrangement() {
    let many: Vec<MarkupPiece<'_>> = (0..100)
        .flat_map(|_| [open("p"), MarkupPiece::Text("x"), MarkupPiece::Close])
        .collect();
    let mut limits = ArrangementLimits::default();
    // The span, and two for each paragraph.
    limits.max_nodes = 201;
    assert_eq!(
        read_label(&many, limits).expect("it renders").counts.nodes,
        201
    );
    limits.max_nodes = 200;
    assert_eq!(
        refused(read_label(&many, limits)),
        IrError::NodeLimitExceeded { max: 200 }
    );

    let mut limits = ArrangementLimits::default();
    let whole = read_label(&many, limits).expect("it renders").html.len();
    limits.max_output_bytes = whole;
    assert!(read_label(&many, limits).is_ok());
    limits.max_output_bytes = whole - 1;
    assert_eq!(
        refused(read_label(&many, limits)),
        IrError::OutputLimitExceeded { limit: whole - 1 }
    );
}

/// The number of the conditional's markers in `tabs.ir`: the slot it reads.
const SHOW: u16 = 4;

#[test]
fn a_component_inside_a_row_leaves_the_rows_of_the_component_around_it_as_they_were() {
    // The inner component writes the same slots as the outer one, from its
    // own rows, and five lists nest: one more than a module may nest.
    let tabs = view("tabs");
    let output = walk_children(ArrangementLimits::default(), |root| {
        tabs_in_tabs(&tabs, 5, root)
    })
    .expect("tabs in tabs");
    let tablist = concat!(
        r#"<div role="tablist" data-control><!--f:l0-->"#,
        r#"<button type="button" role="tab" data-forma-key="a"><!--f:t0-->A<!--/f:t0--></button>"#,
        r#"<button type="button" role="tab" data-forma-key="b"><!--f:t0-->B<!--/f:t0--></button>"#,
        "<!--/f:l0--></div>"
    );
    // Each level writes both of its rows, the second after the first has
    // drawn everything inside it.
    assert_eq!(output.html.matches(tablist).count(), 5);
    let closed = format!(r#"<div data-forma-key="b"><!--f:s{SHOW}--><!--/f:s{SHOW}--></div>"#);
    assert_eq!(output.html.matches(&closed).count(), 5);
    let tail = format!("{closed}<!--/f:l0--></div><!--/f:l0--></div><!--/f:s{SHOW}--></div>");
    assert_eq!(output.html.matches(&tail).count(), 4);
    assert_eq!(output.counts.list_iterations, 5 * 5);
}

#[test]
fn the_mark_gives_its_attributes_to_the_first_element_that_has_it_and_to_no_other() {
    // `<div><i data-control></i><b data-control></b></div>`, `<p></p>` and
    // `<p data-control></p>`.
    let strings = ["div", "i", "b", "p", "data-control", ""];
    let module = |ops: Vec<u8>| {
        IrModule::parse(&build_minimal_ir(&strings, &[], &ops, &[])).expect("a module")
    };
    let marked = |tag| [encode_open_tag(tag, &[(4, 5)]), encode_close_tag(tag)].concat();
    let twice = module(
        [
            encode_open_tag(0, &[]),
            marked(1),
            marked(2),
            encode_close_tag(0),
        ]
        .concat(),
    );
    let never = module([encode_open_tag(3, &[]), encode_close_tag(3)].concat());
    let on_the_root = module(marked(3));
    let added: &[(&str, &str)] = &[("aria-label", "Name"), ("onclick", "alert(1)")];
    let output = walk_children(ArrangementLimits::default(), |root| {
        for (component, key) in [(&twice, "a"), (&never, "b"), (&on_the_root, "c")] {
            let id = [("data-id", key)];
            let mut placed = Component::new(component, SlotData::new(0), key);
            placed.attributes = &id;
            placed.marked = Some(("data-control", added));
            root.component(placed, &mut nothing)?;
        }
        Ok(())
    })
    .expect("three components");
    assert_eq!(
        output.html,
        concat!(
            "<!--f:l0-->",
            r#"<div data-forma-key="a" data-id="a"><i data-control aria-label="Name"></i><b data-control></b></div>"#,
            r#"<p data-forma-key="b" data-id="b"></p>"#,
            r#"<p data-control data-forma-key="c" data-id="c" aria-label="Name"></p>"#,
            "<!--/f:l0-->"
        )
    );
    // Through the walker's attribute writer, as what goes on the root.
    assert!(!output.html.contains("onclick"));
}

#[test]
fn text_slots_names_each_place_by_its_source_and_the_elements_around_it() {
    let tabs = view("tabs");
    let places = text_slots(&tabs).expect("a readable module");
    let seen: Vec<(Vec<&str>, Vec<&str>)> = places
        .iter()
        .map(|place| (place.source.clone(), place.ancestors.clone()))
        .collect();
    assert_eq!(
        seen,
        [
            (vec!["tabs", "title"], vec!["div", "div", "button"]),
            (vec!["tabs", "child"], vec!["div", "div", "div"]),
        ]
    );
    assert_ne!(places[0].slot_id, places[1].slot_id);

    // A place inside an element that keeps no child element can be seen
    // before any request.
    let note = view("note");
    let places = text_slots(&note).expect("a readable module");
    assert_eq!(places.len(), 1);
    assert_eq!(places[0].source, ["child"]);
    assert_eq!(places[0].ancestors, ["label", "textarea"]);
    assert_eq!(places[0].slot_id, slot(&note, "child"));

    // A module cut short is an error and never a wrong answer.
    let whole = build_minimal_ir(&["p"], &[(0, 0, 1, 0, &[])], &[5, 0, 0, 0, 0], &[]);
    let module = IrModule::parse(&whole).expect("one bound text");
    assert_eq!(text_slots(&module).expect("readable").len(), 1);
    let cut = build_minimal_ir(&["p"], &[(0, 0, 1, 0, &[])], &[5, 0, 0], &[]);
    if let Ok(module) = IrModule::parse(&cut) {
        assert!(matches!(
            text_slots(&module),
            Err(IrError::BufferTooShort { .. })
        ));
    }
}

#[test]
fn elements_says_what_a_module_writes_on_each_element_and_what_it_binds_there() {
    // `<label class="field"><span>…</span><input data-control="" value={() => props.value} /></label>`
    let field = view("field");
    let all = elements(&field).expect("a readable module");
    let seen: Vec<(&str, Vec<&str>, Vec<&str>)> = all
        .iter()
        .map(|element| {
            let fixed = element.attributes.iter().map(|(name, _)| *name).collect();
            let bound = element.bound.iter().map(|(name, _)| *name).collect();
            (element.tag, fixed, bound)
        })
        .collect();
    assert_eq!(
        seen,
        [
            ("label", vec!["class"], vec![]),
            ("span", vec![], vec![]),
            ("input", vec!["data-control"], vec!["value"]),
        ]
    );
    assert_eq!(all[0].attributes, [("class", "field")]);
    assert_eq!(all[2].bound, [("value", slot(&field, "value"))]);

    // Every element, whichever way a conditional goes, and in a row of a list once. The first one is the root.
    let tabs = view("tabs");
    let tags: Vec<&str> = elements(&tabs)
        .expect("a readable module")
        .iter()
        .map(|element| element.tag)
        .collect();
    assert_eq!(tags, ["div", "div", "button", "div", "div"]);

    // A module cut short is an error and never a wrong answer.
    let cut = build_minimal_ir(&["p"], &[(0, 0, 1, 0, &[])], &[5, 0, 0], &[]);
    if let Ok(module) = IrModule::parse(&cut) {
        assert!(matches!(
            elements(&module),
            Err(IrError::BufferTooShort { .. })
        ));
    }
}

// ---------------------------------------------------------------------------
// What a request cannot make of it
// ---------------------------------------------------------------------------

#[test]
fn what_a_request_brings_is_text_or_an_attribute_value_and_never_markup() {
    let (card, leaf) = (view("card"), view("label"));
    let child = [slot(&card, "child")];
    let hostile = "<!--/f:l0--></div><script>alert(1)</script><!--f:l0-->";
    let output = walk_children(ArrangementLimits::default(), |root| {
        // Whatever the slot of a child position holds is not written.
        let held = values(&card, &[("child", text(hostile))]);
        let mut outer = Component::new(&card, held, "a\"><script>\0\r\n");
        outer.child_slots = &child;
        outer.attributes = &[
            ("title", "\"><img src=x onerror=alert(1)>"),
            ("onclick", "alert(1)"),
            ("href", "javascript:alert(1)"),
            ("x y", "a name that is none"),
            ("hidden", ""),
        ];
        root.component(outer, &mut |position, children| {
            assert!(matches!(position.value, SlotValue::Text(held) if held == hostile));
            children.component(label(&leaf, "k", hostile), &mut nothing)
        })
    })
    .expect("it renders");
    let mut text_written = String::new();
    escape_text(&mut text_written, hostile);
    let mut title = String::new();
    escape_attribute(&mut title, "\"><img src=x onerror=alert(1)>");
    assert_eq!(
        output.html,
        format!(
            concat!(
                "<!--f:l0-->",
                "<div class=\"card\" data-forma-key=\"a&quot;&gt;&lt;script&gt;\u{FFFD}\n\" title=\"{}\" hidden><!--f:l0-->",
                "<span class=\"label\" data-forma-key=\"k\"><!--f:t0-->{}<!--/f:t0--></span>",
                "<!--/f:l0--></div><!--/f:l0-->"
            ),
            title, text_written
        )
    );
    // The good is there, and the bad is not: one element for each of the
    // two components, and the two lists that the walker wrote itself.
    assert_eq!(
        output.html.matches('<').count() - output.html.matches("<!--").count(),
        4
    );
    assert_eq!(output.html.matches("<!--f:l0-->").count(), 2);
    assert!(!output.html.contains("<script"));
    assert!(!output.html.contains("onclick"));
    assert!(!output.html.contains("javascript:"));
    assert!(output
        .html
        .contains("&lt;script&gt;alert(1)&lt;/script&gt;"));
}

#[test]
fn the_escapers_write_what_the_walker_writes() {
    let module = view("field");
    for value in [
        "plain",
        "a < b > c & d \"e\" 'f'",
        "cr\rcrlf\r\nnul\0end",
        "\u{1F600} é",
    ] {
        let slots = values(&module, &[("label", text(value)), ("value", text(value))]);
        let html = walk_to_html(&module, &slots).expect("a page");
        let (mut as_text, mut as_attribute) = (String::new(), String::new());
        escape_text(&mut as_text, value);
        escape_attribute(&mut as_attribute, value);
        assert!(
            html.contains(&format!("<!--f:t0-->{as_text}<!--/f:t0-->")),
            "{value:?}: {html}"
        );
        assert!(
            html.contains(&format!(" value=\"{as_attribute}\"")),
            "{value:?}: {html}"
        );
    }
    let mut out = String::from("kept ");
    escape_text(&mut out, "<");
    escape_attribute(&mut out, "\"");
    assert_eq!(out, "kept &lt;&quot;");
}

// ---------------------------------------------------------------------------
// The limits hold for the whole arrangement
// ---------------------------------------------------------------------------

#[test]
fn each_limit_counts_the_whole_arrangement_and_ends_it_without_html() {
    let whole = surface(ArrangementLimits::default()).expect("the surface renders");
    let (bytes, nodes, rows) = (
        whole.counts.bytes,
        whole.counts.nodes,
        whole.counts.list_iterations,
    );
    // The outermost position, and one in each of the six components that have
    // one.
    let positions = whole.html.matches("<!--f:l0-->").count();
    assert_eq!(
        (bytes, nodes, rows, positions),
        (whole.html.len(), 16, 11, 7)
    );

    // What the surface takes is admitted to the unit, and one less is not.
    // No component of the surface comes near any of these numbers alone.
    let mut exact = ArrangementLimits::default();
    exact.max_output_bytes = bytes;
    exact.max_nodes = nodes;
    exact.max_list_iterations = rows;
    exact.max_child_positions = positions;
    assert_eq!(
        surface(exact).expect("exactly what it takes").html,
        whole.html
    );

    let mut less = exact;
    less.max_output_bytes = bytes - 1;
    let failure = surface(less).expect_err("one byte less");
    assert_eq!(
        failure.error,
        IrError::OutputLimitExceeded { limit: bytes - 1 }
    );
    // The failure says how far the walk had got, and holds no HTML.
    assert!(failure.counts.bytes < bytes && failure.counts.nodes == nodes);

    let mut less = exact;
    less.max_nodes = nodes - 1;
    let failure = surface(less).expect_err("one node less");
    assert_eq!(failure.error, IrError::NodeLimitExceeded { max: nodes - 1 });
    assert_eq!(failure.counts.nodes, nodes - 1);

    let mut less = exact;
    less.max_list_iterations = rows - 1;
    let failure = surface(less).expect_err("one row less");
    assert_eq!(failure.error, IrError::ListBudgetExceeded { max: rows - 1 });
    assert_eq!(failure.counts.list_iterations, rows - 1);

    let mut less = exact;
    less.max_child_positions = positions - 1;
    assert_eq!(
        refused(surface(less)),
        IrError::ChildPositionLimitExceeded { max: positions - 1 }
    );
    less.max_child_positions = 0;
    assert_eq!(
        refused(surface(less)),
        IrError::ChildPositionLimitExceeded { max: 0 }
    );
}

#[test]
fn the_rows_of_a_components_own_lists_and_the_components_share_one_budget() {
    let tabs = view("tabs");
    let whole = walk_children(ArrangementLimits::default(), |root| {
        tabs_in_tabs(&tabs, 2, root)
    })
    .expect("tabs in tabs");
    // Two components, and two lists of two rows in each.
    assert_eq!(whole.counts.list_iterations, 10);
    let mut limits = ArrangementLimits::default();
    limits.max_list_iterations = 10;
    assert!(walk_children(limits, |root| tabs_in_tabs(&tabs, 2, root)).is_ok());
    limits.max_list_iterations = 9;
    assert_eq!(
        refused(walk_children(limits, |root| tabs_in_tabs(&tabs, 2, root))),
        IrError::ListBudgetExceeded { max: 9 }
    );
}

#[test]
fn an_arrangement_nests_as_deep_as_a_page_may_and_no_deeper() {
    let (card, leaf, tabs) = (view("card"), view("label"), view("tabs"));
    // 63 cards and the label in the last: 64 levels.
    let deepest = walk_children(ArrangementLimits::default(), |root| {
        cards(&card, &leaf, 63, root)
    })
    .expect("64 levels");
    assert_eq!(deepest.counts.list_iterations, 64);
    assert!(deepest.html.contains("deep"));
    let failure = walk_children(ArrangementLimits::default(), |root| {
        cards(&card, &leaf, 64, root)
    })
    .expect_err("65 levels");
    assert_eq!(failure.error, IrError::RecursionLimitExceeded);
    assert_eq!(failure.counts.list_iterations, 65);

    // A list and a conditional around a position are levels too: a tabs
    // component in a panel of another stands three levels below it.
    assert!(
        walk_children(ArrangementLimits::default(), |root| tabs_in_tabs(
            &tabs, 21, root
        ))
        .is_ok()
    );
    assert_eq!(
        refused(walk_children(ArrangementLimits::default(), |root| {
            tabs_in_tabs(&tabs, 22, root)
        })),
        IrError::RecursionLimitExceeded
    );
}

#[test]
fn the_deepest_arrangement_fits_a_small_stack() {
    let walked = std::thread::Builder::new()
        .stack_size(STACK)
        .spawn(|| {
            let (card, leaf) = (view("card"), view("label"));
            walk_children(ArrangementLimits::default(), |root| {
                cards(&card, &leaf, 63, root)
            })
            .map(|output| output.counts.list_iterations)
            .map_err(|failure| failure.error)
        })
        .expect("a thread")
        .join()
        .expect("no overflow");
    assert_eq!(walked, Ok(64));
}

/// A spawned thread, and a worker of an async runtime, has 2 MiB unless it is
/// given more. The deepest arrangement leaves a quarter of that to its caller
/// in an unoptimized build, whose frames are many times larger (measured:
/// 1,201 KiB), and seven eighths in an optimized one (measured: 129 KiB). The
/// deepest page, 64 conditionals one inside the other, takes 993 KiB and
/// 33 KiB.
const STACK: usize = if cfg!(debug_assertions) {
    1536 * 1024
} else {
    256 * 1024
};

// ---------------------------------------------------------------------------
// A component is one keyed row
// ---------------------------------------------------------------------------

#[test]
fn two_components_of_one_position_cannot_have_one_key() {
    let (card, leaf) = (view("card"), view("label"));
    let child = [slot(&card, "child")];
    let pair = |first: &'static str, second: &'static str| {
        walk_children(ArrangementLimits::default(), |root| {
            let mut outer = Component::new(&card, SlotData::new_from_defaults(&card.slots), "card");
            outer.child_slots = &child;
            root.component(outer, &mut |_, children| {
                children.component(label(&leaf, first, "one"), &mut nothing)?;
                children.component(label(&leaf, "between", "two"), &mut nothing)?;
                children.component(label(&leaf, second, "three"), &mut nothing)
            })
        })
    };
    assert_eq!(
        refused(pair("same", "same")),
        child_refusal(2, ListKeyReason::Duplicate { first_row: 0 })
    );
    // The key is compared as it is written: under value rule 1.
    assert_eq!(
        refused(pair("a\r\nb", "a\nb")),
        child_refusal(2, ListKeyReason::Duplicate { first_row: 0 })
    );
    assert!(pair("a", "A").is_ok());
    // In another position the same key is another row: the card's own key
    // is used again inside it.
    assert!(pair("card", "other").is_ok());
}

#[test]
fn the_key_is_the_walkers_to_write() {
    let leaf = view("label");
    let authored = walk_children(ArrangementLimits::default(), |root| {
        let mut one = label(&leaf, "k", "x");
        one.attributes = &[("Data-Forma-Key", "mine")];
        root.component(one, &mut nothing)
    });
    assert_eq!(
        refused(authored),
        child_refusal(0, ListKeyReason::AuthoredKey)
    );
    // Nor on the element with a mark, which may be a row of the component's
    // own list.
    let on_the_mark = walk_children(ArrangementLimits::default(), |root| {
        let mut one = label(&leaf, "k", "x");
        one.marked = Some(("class", &[("data-forma-key", "mine")]));
        root.component(one, &mut nothing)
    });
    assert_eq!(
        refused(on_the_mark),
        child_refusal(0, ListKeyReason::AuthoredKey)
    );

    // `<p data-forma-key="mine"></p>`
    let module = IrModule::parse(&build_minimal_ir(
        &["p", "data-forma-key", "mine"],
        &[],
        &[encode_open_tag(0, &[(1, 2)]), encode_close_tag(0)].concat(),
        &[],
    ))
    .expect("a module");
    let in_the_module = walk_children(ArrangementLimits::default(), |root| {
        root.component(Component::new(&module, SlotData::new(0), "k"), &mut nothing)
    });
    assert_eq!(
        refused(in_the_module),
        child_refusal(0, ListKeyReason::AuthoredKey)
    );
}

#[test]
fn a_component_that_is_not_one_balanced_element_is_refused() {
    let strings = ["p", "words"];
    let module = |ops: Vec<u8>| {
        IrModule::parse(&build_minimal_ir(&strings, &[(0, 1, 1, 0, &[])], &ops, &[]))
            .expect("a module")
    };
    let element = || [encode_open_tag(0, &[]), encode_close_tag(0)].concat();
    let shape = |roots, stray_content| ListKeyReason::RowShape {
        roots,
        stray_content,
    };
    let cases = [
        (Vec::new(), shape(0, false)),
        (encode_text(1), shape(0, true)),
        ([element(), element()].concat(), shape(2, false)),
        ([element(), encode_text(1)].concat(), shape(1, true)),
        (encode_open_tag(0, &[]), ListKeyReason::UnbalancedRow),
        // It closes the element it stands in.
        (
            [encode_close_tag(0), element()].concat(),
            ListKeyReason::UnbalancedRow,
        ),
    ];
    let (card, leaf) = (view("card"), view("label"));
    let child = [slot(&card, "child")];
    for (ops, reason) in cases {
        let odd = module(ops);
        let result = walk_children(ArrangementLimits::default(), |root| {
            let mut outer = Component::new(&card, SlotData::new_from_defaults(&card.slots), "card");
            outer.child_slots = &child;
            root.component(outer, &mut |_, children| {
                children.component(label(&leaf, "first", "good"), &mut nothing)?;
                children.component(Component::new(&odd, SlotData::new(0), "odd"), &mut nothing)
            })
        });
        assert_eq!(
            refused(result),
            child_refusal(1, reason.clone()),
            "{reason:?}"
        );
    }
    // A position that stands beside the root of its component, and not in it.
    let beside = module([vec![5, 0, 0, 0, 0], element()].concat());
    let result = walk_children(ArrangementLimits::default(), |root| {
        let mut outer = Component::new(&beside, SlotData::new(1), "outer");
        outer.child_slots = &[0];
        root.component(outer, &mut nothing)
    });
    assert_eq!(refused(result), child_refusal(0, shape(1, true)));
}

#[test]
fn a_child_position_where_no_element_can_stand_is_refused() {
    // In a textarea, which the compiler admits.
    let (note, leaf) = (view("note"), view("label"));
    let child = [slot(&note, "child")];
    let mut asked = 0;
    let result = walk_children(ArrangementLimits::default(), |root| {
        let mut outer = Component::new(&note, SlotData::new_from_defaults(&note.slots), "note");
        outer.child_slots = &child;
        root.component(outer, &mut |_, children| {
            asked += 1;
            children.component(label(&leaf, "k", "x"), &mut nothing)
        })
    });
    assert_eq!(
        refused(result),
        IrError::InvalidChildPosition { slot_id: child[0] }
    );
    assert_eq!(asked, 0, "the caller is not asked");

    // By hand: in a select that is bound to a value; in an option of one
    // whose value is its text, where a select without a value has taken the
    // place of the first; and before the element of an island. Slot 0 is the
    // position, slot 1 the select's value.
    let strings = ["select", "value", "div", "Widget", "option"];
    let position = vec![5, 0, 0, 0, 0];
    let bound_select = [
        encode_open_tag(0, &[]),
        vec![6, 1, 0, 0, 0, 1, 0],
        position.clone(),
        encode_close_tag(0),
    ]
    .concat();
    let open_option = [
        encode_open_tag(0, &[]),
        vec![6, 1, 0, 0, 0, 1, 0],
        encode_open_tag(4, &[]),
        encode_open_tag(0, &[]),
        position.clone(),
        encode_close_tag(0),
        encode_close_tag(4),
        encode_close_tag(0),
    ]
    .concat();
    let island = [
        encode_open_tag(2, &[]),
        vec![11, 0, 0],
        position.clone(),
        encode_open_tag(2, &[]),
        encode_close_tag(2),
        vec![12, 0, 0],
        encode_close_tag(2),
    ]
    .concat();
    let slots: [Slot<'_>; 2] = [(0, 1, 1, 0, &[]), (1, 1, 1, 0, &[])];
    for (ops, islands) in [
        (bound_select, Vec::new()),
        (open_option, Vec::new()),
        (island, vec![(0_u16, 1_u8, 0_u8, 3_u32, 7_u32, &[][..])]),
    ] {
        let module = IrModule::parse(&build_declared_fixture(&strings, &slots, &ops, &islands))
            .expect("a module");
        let mut data = SlotData::new(2);
        data.set(1, text("b"));
        let result = walk_children(ArrangementLimits::default(), |root| {
            let mut outer = Component::new(&module, data, "outer");
            outer.child_slots = &[0];
            root.component(outer, &mut nothing)
        });
        assert_eq!(
            refused(result),
            IrError::InvalidChildPosition { slot_id: 0 }
        );
    }
}

// ---------------------------------------------------------------------------
// An error ends the whole arrangement
// ---------------------------------------------------------------------------

#[test]
fn an_error_that_the_caller_drops_still_ends_the_arrangement() {
    let (card, leaf) = (view("card"), view("label"));
    let child = [slot(&card, "child")];
    let mut later = Vec::new();
    let result = walk_children(ArrangementLimits::default(), |root| {
        let mut outer = Component::new(&card, SlotData::new_from_defaults(&card.slots), "card");
        outer.child_slots = &child;
        // The caller looks at no result.
        let _ = root.component(outer, &mut |_, children| {
            let _ = children.component(label(&leaf, "same", "one"), &mut nothing);
            let _ = children.component(label(&leaf, "same", "two"), &mut nothing);
            later.push(children.component(label(&leaf, "other", "three"), &mut nothing));
            Ok(())
        });
        later.push(root.component(label(&leaf, "after", "four"), &mut nothing));
        Ok(())
    });
    let duplicate = child_refusal(1, ListKeyReason::Duplicate { first_row: 0 });
    let failure = result.expect_err("the walk failed");
    assert_eq!(failure.error, duplicate);
    // Whatever is asked for after the refusal gets the same answer, and
    // nothing more is written.
    assert_eq!(later, [Err(duplicate.clone()), Err(duplicate)]);
    assert_eq!(failure.counts.list_iterations, 3);
}

#[test]
fn an_error_of_the_caller_ends_the_arrangement_with_that_error() {
    let (card, leaf) = (view("card"), view("label"));
    let child = [slot(&card, "child")];
    let own = IrError::InvalidName("the caller's reason".to_string());
    let result = walk_children(ArrangementLimits::default(), |root| {
        let mut outer = Component::new(&card, SlotData::new_from_defaults(&card.slots), "card");
        outer.child_slots = &child;
        root.component(outer, &mut |_, children| {
            children.component(label(&leaf, "k", "x"), &mut nothing)?;
            Err(own.clone())
        })
    });
    assert_eq!(refused(result), own);
    let at_the_root = walk_children(ArrangementLimits::default(), |_| Err(own.clone()));
    assert_eq!(refused(at_the_root), own);
}

#[test]
fn a_panic_of_the_caller_is_an_error_and_the_next_arrangement_renders() {
    let (card, leaf) = (view("card"), view("label"));
    let child = [slot(&card, "child")];
    let attempt = |panics: bool| {
        walk_children(ArrangementLimits::default(), |root| {
            let mut outer = Component::new(&card, SlotData::new_from_defaults(&card.slots), "card");
            outer.child_slots = &child;
            root.component(outer, &mut |_, children| {
                assert!(!panics, "the caller's own fault");
                children.component(label(&leaf, "k", "x"), &mut nothing)
            })
        })
    };
    let failure = attempt(true).expect_err("the panic is caught");
    assert!(
        matches!(&failure.error, IrError::Panicked { message } if message.contains("the caller's own fault")),
        "{failure}"
    );
    assert!(attempt(false).is_ok());
}

#[test]
fn a_panic_that_the_caller_catches_itself_still_ends_the_arrangement() {
    let (card, leaf) = (view("card"), view("label"));
    let child = [slot(&card, "child")];
    let outer = |key| {
        let mut outer = Component::new(&card, SlotData::new_from_defaults(&card.slots), key);
        outer.child_slots = &child;
        outer
    };
    // A component whose own part panics, behind a caller who catches that and
    // reports no error.
    let attempt = |into: &mut Children<'_>| {
        let caught = catch_unwind(AssertUnwindSafe(|| {
            into.component(outer("inner"), &mut |_, _| panic!("the caller's own fault"))
        }));
        assert!(caught.is_err());
    };
    // In the outermost position, and in the position of a component. Half of
    // a component is in the output, so there is no document.
    let at_the_root = walk_children(ArrangementLimits::default(), |root| {
        attempt(root);
        Ok(())
    });
    let inside = walk_children(ArrangementLimits::default(), |root| {
        root.component(outer("outer"), &mut |_, children| {
            attempt(children);
            Ok(())
        })
    });
    for result in [at_the_root, inside] {
        let error = refused(result);
        assert!(matches!(error, IrError::Panicked { .. }), "{error}");
    }

    // A caller who goes on is told so, and nothing more is written.
    let mut later = Ok(());
    let failure = walk_children(ArrangementLimits::default(), |root| {
        attempt(root);
        later = root.component(label(&leaf, "after", "x"), &mut nothing);
        Ok(())
    })
    .expect_err("the walk failed");
    assert_eq!(later, Err(failure.error));
    assert_eq!(failure.counts.list_iterations, 1);

    // A panic of the caller's own code that never reached a component leaves
    // the walk whole.
    let output = walk_children(ArrangementLimits::default(), |root| {
        assert!(catch_unwind(|| panic!("beside the walk")).is_err());
        root.component(label(&leaf, "k", "x"), &mut nothing)
    });
    assert!(output.is_ok());
}

// ---------------------------------------------------------------------------
// Islands
// ---------------------------------------------------------------------------

/// A page of the compiler's corpus with one root and an island in it:
/// `<main><h1>…</h1><span>…</span><em island>{status}</em></main>`.
fn chip() -> IrModule {
    let bytes = fs::read(fixtures().join("js-emitter/barrel-exports.ir")).expect("the corpus");
    IrModule::parse(&bytes).expect("valid FMIR")
}

#[test]
fn the_islands_of_all_components_are_numbered_in_one_state() {
    let (card, chip) = (view("card"), chip());
    let child = [slot(&card, "child")];
    let page = walk_to_html_counted(
        &chip,
        &SlotData::new_from_defaults(&chip.slots),
        WalkLimits::default(),
    )
    .expect("the page of the corpus");
    assert_eq!(page.island_state.len(), 1);

    let output = walk_children(ArrangementLimits::default(), |root| {
        let mut outer = Component::new(&card, SlotData::new_from_defaults(&card.slots), "card");
        outer.child_slots = &child;
        root.component(outer, &mut |_, children| {
            for key in ["first", "second"] {
                let slots = SlotData::new_from_defaults(&chip.slots);
                children.component(Component::new(&chip, slots, key), &mut nothing)?;
            }
            Ok(())
        })
    })
    .expect("two components with an island each");
    // Each occurrence has its own number, in the order of the walk, and its
    // own entry in the one envelope.
    assert_eq!(output.island_state.len(), 2);
    let one = page.island_state.as_json();
    let (start, end) = (
        one.find("\"i\":[").expect("entries") + 5,
        one.rfind(']').expect("entries"),
    );
    let entry = &one[start..end];
    assert!(entry.starts_with("{\"h\":"), "{one}");
    assert_eq!(
        output.island_state.as_json(),
        format!("{}{entry},{entry}{}", &one[..start], &one[end..])
    );
    for occurrence in 0..2 {
        assert_eq!(
            output
                .html
                .matches(&format!("data-forma-state=\"{occurrence}\""))
                .count(),
            1
        );
    }
    // But for the key and the number, each is the page of its module.
    let first = page.html.replacen(
        "<main id=\"app\"",
        "<main id=\"app\" data-forma-key=\"first\"",
        1,
    );
    assert!(output.html.contains(&first), "{}", output.html);
}

#[test]
fn a_failure_names_the_islands_that_were_open_in_each_component_on_the_way() {
    let chip = chip();
    let places = text_slots(&chip).expect("a readable module");
    let in_the_island = places
        .iter()
        .find(|place| place.ancestors == ["main", "em"])
        .expect("the island's text");
    // Hand-built: an island whose element holds a child position (slot 0).
    let strings = ["section", "Shell", "child"];
    let ops = [
        vec![11, 0, 0],
        encode_open_tag(0, &[]),
        vec![5, 0, 0, 0, 0],
        encode_close_tag(0),
        vec![12, 0, 0],
    ]
    .concat();
    let islands: [Island<'_>; 1] = [(0, 1, 0, 1, 0, &[])];
    let shell = IrModule::parse(&build_declared_fixture(
        &strings,
        &[(0, 2, 1, 0, &[])],
        &ops,
        &islands,
    ))
    .expect("a module");

    let attempt = |status: &str| {
        walk_children(ArrangementLimits::default(), |root| {
            let mut outer = Component::new(&shell, SlotData::new(1), "shell");
            outer.child_slots = &[0];
            root.component(outer, &mut |_, children| {
                let mut slots = SlotData::new_from_defaults(&chip.slots);
                slots.set(in_the_island.slot_id, text(status));
                children.component(Component::new(&chip, slots, "chip"), &mut nothing)
            })
        })
    };
    // The stand-in for a component that panics, inside the inner island.
    let failure = attempt(FAULT_TRIGGER).expect_err("the walk panicked");
    assert!(
        matches!(failure.error, IrError::Panicked { .. }),
        "{failure}"
    );
    assert_eq!(failure.component_path, ["Shell", "StatusChip"]);
    // The same arrangement with another value renders, islands and all.
    let output = attempt("fine").expect("it renders");
    assert_eq!(output.island_state.len(), 2);
    assert!(output.html.contains("data-forma-component=\"Shell\""));
    assert!(output.html.contains("<!--f:t1-->fine<!--/f:t1-->"));
}
