//! The catalog Forma Data that the crate brings is the one of `@getforma/a2ui-data`, and its builders write what a page
//! with both catalogs takes.

use std::sync::Arc;

use forma_a2ui::typed::path;
use forma_a2ui::{basic, data, dataset, Catalog, Surface};
use serde_json::{json, Value};

/// A published crate cannot reach outside its folder, so it has copies. After a change to the catalog or to the
/// generator: `cp packages/a2ui-data/src/generated/{catalog.json,instructions.md} crates/forma-a2ui/src/data/`, and
/// `cargo run -p forma-a2ui --features build --example write_builders -- crates/forma-a2ui/src/data/catalog.json crates/forma-a2ui/examples/builders/data.rs`.
#[test]
fn the_document_and_the_instructions_are_the_ones_of_the_package() {
    let document = include_str!("../../../packages/a2ui-data/src/generated/catalog.json");
    let instructions = include_str!("../../../packages/a2ui-data/src/generated/instructions.md");
    for (copy, own, generated) in [
        ("catalog.json", data::CATALOG, document),
        ("instructions.md", data::INSTRUCTIONS, instructions),
    ] {
        assert!(
            own == generated,
            "copy packages/a2ui-data/src/generated/{copy} to crates/forma-a2ui/src/data/{copy}"
        );
    }
    // The builders, the module of the numbers and the document name one catalog.
    let read: Value = serde_json::from_str(data::CATALOG).expect("the document is JSON");
    assert_eq!(read["catalogId"], data::CATALOG_ID);
    assert_eq!(dataset::CATALOG_ID, data::CATALOG_ID);
}

fn catalog(document: &str) -> Arc<Catalog> {
    let document = serde_json::from_str(document).expect("the document is JSON");
    Arc::new(Catalog::from_json(&document).expect("the document is a catalog"))
}

/// The components of a surface as they are sent.
fn components(surface: &Surface) -> Vec<Value> {
    let paint = json!(surface.paint().expect("the surface is whole"));
    let components = paint["createSurface"]["components"].as_array().cloned();
    components.expect("a list")
}

/// A table whose headings sort, with a button for more.
fn stations() -> data::Table {
    data::Table::new()
        .title("Stations")
        .data(path("/app/stations"))
        .sort_by(path("/view/by"))
        .descending(path("/view/descending"))
        .sort(data::TableSort::new())
        .more(data::TableMore::new())
}

#[test]
fn a_builder_of_forma_data_names_its_catalog_in_a_surface_of_the_basic_catalog_and_in_one_of_its_own_does_not(
) {
    let (first, second) = (catalog(basic::CATALOG), catalog(data::CATALOG));
    let mut both = Surface::new("board", &[Arc::clone(&first), Arc::clone(&second)])
        .expect("a surface of the Basic Catalog");
    let rides = data::Figure::new()
        .label("Rides")
        .figure(path("/app/rides"));
    both.add("root", basic::Column::new().children(["rides", "stations"]))
        .and_then(|surface| surface.add("rides", rides))
        .and_then(|surface| surface.add("stations", stations()))
        .expect("components of both catalogs");
    let id = "https://getforma.dev/a2ui/catalogs/data/v1/catalog.json";
    // What `sort_rows` carries comes from the declaration of the catalog, and nobody writes it.
    let table = json!({
        "id": "stations", "component": "Table", "@catalogId": id, "title": "Stations", "data": { "@path": "/app/stations" },
        "sortBy": { "@path": "/view/by" }, "descending": { "@path": "/view/descending" },
        "sort": { "event": { "name": "sort_rows", "context": { "by": { "@path": "/view/by" }, "descending": { "@path": "/view/descending" } } } },
        "more": { "event": { "name": "more_rows" } }
    });
    assert_eq!(
        components(&both),
        [
            json!({ "id": "root", "component": "Column", "children": ["rides", "stations"] }),
            json!({ "id": "rides", "component": "Figure", "@catalogId": id, "label": "Rides", "figure": { "@path": "/app/rides" } }),
            table.clone(),
        ]
    );

    // The other way round: the catalog is the surface's own, so a page that has it alone draws this.
    let mut own = Surface::new("stations", &[second]).expect("a surface of Forma Data");
    own.add("root", stations()).expect("a table");
    let mut alone = table;
    alone["id"] = json!("root");
    alone
        .as_object_mut()
        .expect("an object")
        .remove("@catalogId");
    assert_eq!(components(&own), [alone]);

    // Where the page does not have the catalog, the line that adds the component says so.
    let mut basic = Surface::new("board", &[first]).expect("a surface of the Basic Catalog");
    let refused = basic.add("root", stations()).expect_err("no such catalog");
    assert!(refused[0].message.contains(id), "{refused:?}");
}

/// A figure of Forma Data beside a column of the Basic Catalog, with the numbers that `dataset` places for it.
#[test]
fn a_figure_stands_in_a_surface_of_the_basic_catalog_with_its_numbers_in_the_data(
) -> Result<(), Box<dyn std::error::Error>> {
    fn draw(surface: &mut Surface) -> Result<(), Failure> {
        let parcels = dataset::Figure::new(48210)?
            .previous(45310)?
            .period("week 49");
        let figure = data::Figure::new()
            .label("Parcels")
            .figure(path("/app/parcels"));
        surface
            .add("root", basic::Column::new().children(["parcels"]))?
            .add("parcels", figure)?
            .data("/app/parcels", parcels.placed())?;
        Ok(())
    }
    let catalogs = [catalog(basic::CATALOG), catalog(data::CATALOG)];
    let mut surface = Surface::new("week", &catalogs).expect("a surface");
    draw(&mut surface).expect("the surface is right");
    let paint = json!(surface.paint().expect("a message"));
    let placed = &paint["createSurface"]["dataModel"]["app"]["parcels"];
    assert_eq!(placed["value"], 48210);
    assert_eq!(placed["previous"], 45310);
    Ok(())
}

/// What an application's handler answers with: a type that takes both.
#[derive(Debug)]
#[allow(dead_code)]
enum Failure {
    Data(dataset::DatasetError),
    Surface(Vec<forma_a2ui::Problem>),
}
impl From<dataset::DatasetError> for Failure {
    fn from(error: dataset::DatasetError) -> Self {
        Self::Data(error)
    }
}
impl From<Vec<forma_a2ui::Problem>> for Failure {
    fn from(problems: Vec<forma_a2ui::Problem>) -> Self {
        Self::Surface(problems)
    }
}
