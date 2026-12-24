//! Components that a caller arranges while it answers a request (FORMA-509),
//! and the pages that must not change because of them.
#![allow(missing_docs)]

use forma_ir::props::BoundProps;
use forma_ir::{
    walk_to_html, walk_to_html_counted, IrModule, SlotData, SlotSource, SlotType, SlotValue,
    WalkLimits,
};
use std::fmt::Write as _;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::Arc;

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
