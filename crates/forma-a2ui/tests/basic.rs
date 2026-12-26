//! The Basic Catalog that the crate brings is the vendored one, and so is everything that is made from it.
#![cfg(feature = "basic")]

use std::sync::Arc;

use forma_a2ui::basic::{self, Button, Column, Text};
use forma_a2ui::typed::Event;
use forma_a2ui::{Catalog, Surface};

/// A published crate cannot reach outside its folder, so it has copies. After a change upstream or to the
/// generator: `cp spec/vendor/a2ui/upstream/catalogs/basic/v1/catalog.json crates/forma-a2ui/src/basic/catalog.json`
/// and `cp packages/a2ui/src/generated/basic-instructions.md crates/forma-a2ui/src/basic/instructions.md`.
#[test]
fn the_document_and_the_instructions_are_the_ones_of_this_repository() {
    let vendored =
        include_str!("../../../spec/vendor/a2ui/upstream/catalogs/basic/v1/catalog.json");
    let generated = include_str!("../../../packages/a2ui/src/generated/basic-instructions.md");
    assert!(
        basic::CATALOG == vendored,
        "src/basic/catalog.json is not the vendored document"
    );
    assert!(
        basic::INSTRUCTIONS == generated,
        "src/basic/instructions.md is not the generated text"
    );
}

#[test]
fn a_surface_is_built_with_the_document_and_the_builders_of_the_module_alone() {
    let document = serde_json::from_str(basic::CATALOG).expect("the document is JSON");
    let catalogs = [Arc::new(
        Catalog::from_json(&document).expect("the document is a catalog"),
    )];
    assert_eq!(catalogs[0].id(), basic::CATALOG_ID);
    let mut surface =
        Surface::new("greeting", &catalogs).expect("the catalog is the surface's own");
    surface
        .add("root", Column::new().children(["words", "wave"]))
        .and_then(|surface| surface.add("words", Text::new().text("Hello.")))
        .and_then(|surface| {
            surface.add(
                "wave",
                Button::new().child("label").action(Event::new("wave")),
            )
        })
        .and_then(|surface| surface.add("label", Text::new().text("Wave back")))
        .expect("every component is of the catalog");
    let paint = serde_json::to_value(surface.paint().expect("the surface is whole"))
        .expect("a message is JSON");
    assert_eq!(paint["createSurface"]["catalogId"], basic::CATALOG_ID);
    assert_eq!(
        paint["createSurface"]["components"]
            .as_array()
            .map(Vec::len),
        Some(4)
    );
    // A component that the catalog does not have is refused, by the document that the module brought.
    assert!(surface
        .component("stray", "Carousel", serde_json::json!({}))
        .is_err());
}

/// The lines of the README about the module stand there as they run here.
#[test]
fn the_lines_of_the_readme_run() -> Result<(), forma_a2ui::CatalogError> {
    use forma_a2ui::basic::CATALOG;

    let readme = include_str!("../README.md");
    // README
    let document = serde_json::from_str(CATALOG).expect("the document is JSON");
    let catalogs = [Arc::new(Catalog::from_json(&document)?)];
    // README
    assert_eq!(catalogs[0].id(), basic::CATALOG_ID);
    let own = include_str!("basic.rs");
    let lines = [
        r#"let document = serde_json::from_str(CATALOG).expect("the document is JSON");"#,
        "let catalogs = [Arc::new(Catalog::from_json(&document)?)];",
    ];
    for line in lines {
        assert!(readme.contains(line), "the README has no line {line:?}");
        assert!(
            own.contains(line),
            "this test does not run the line {line:?}"
        );
    }
    Ok(())
}
