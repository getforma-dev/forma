//! What one drawing of a surface costs a server: `cargo run --release -p forma-a2ui --features ssr --example
//! served_cost -- <built folder> <catalog.json>`.
//!
//! The surface is the one that docs/design/agent-ui/SSR.md section 8 measures: a Card, a Column, a List from a
//! template (each row a Row of two Texts), a field and a Button, with 10, 100 and 1,000 rows, which are 36, 306 and
//! 3,006 components. It prints the fastest of 200 drawings of each, and the bytes of the HTML and of the block.

#![allow(clippy::print_stdout)] // it reports to whoever runs it

use std::path::Path;
use std::sync::Arc;
use std::time::Instant;

use forma_a2ui::ssr::{render, Page, Views};
use forma_a2ui::{Catalog, Surface};
use serde_json::{json, Value};

fn read(path: &Path) -> Result<Value, Box<dyn std::error::Error>> {
    Ok(serde_json::from_str(&std::fs::read_to_string(path)?)?)
}

fn main() -> Result<(), Box<dyn std::error::Error>> {
    let arguments: Vec<String> = std::env::args().skip(1).collect();
    let [built, document] = arguments.as_slice() else {
        return Err("usage: served_cost <built folder> <catalog.json>".into());
    };
    let built = Path::new(built);
    let catalog = Arc::new(Catalog::from_json(&read(Path::new(document))?)?);
    let manifest = read(&built.join("manifest.json"))?;
    let listed = &manifest["catalogs"][catalog.id()];
    let mut modules = Vec::new();
    for (name, file) in listed["views"]
        .as_object()
        .ok_or("the manifest has no views for the catalog")?
    {
        modules.push((
            name.clone(),
            std::fs::read(built.join(file.as_str().ok_or("a view without a file")?))?,
        ));
    }
    let started = Instant::now();
    let views = [Views::new(Arc::clone(&catalog), &listed["server"], modules)
        .map_err(|errors| errors[0].to_string())?];
    println!(
        "The views of {} components are checked in {:?}.",
        catalog.components().len(),
        started.elapsed()
    );

    let page = Page {
        locale: "en".to_owned(),
        time_zone: None,
        media_origins: Vec::new(),
        label: "Assistant".to_owned(),
        address: None,
    };
    println!("| Components | HTML, bytes | Block, bytes | One drawing |");
    println!("|---|---|---|---|");
    for rows in [10, 100, 1_000] {
        let mut surface = Surface::new("orders", &[Arc::clone(&catalog)])
            .map_err(|problems| problems[0].to_string())?;
        let add = |surface: &mut Surface, id: &str, name: &str, settings: Value| {
            surface
                .component(id, name, settings)
                .map(|_| ())
                .map_err(|problems| problems[0].to_string())
        };
        add(&mut surface, "root", "Card", json!({ "child": "column" }))?;
        add(
            &mut surface,
            "column",
            "Column",
            json!({ "children": ["list", "field", "button"] }),
        )?;
        add(
            &mut surface,
            "list",
            "List",
            json!({ "children": { "componentId": "row", "path": "/rows" } }),
        )?;
        add(
            &mut surface,
            "row",
            "Row",
            json!({ "children": ["name", "amount"] }),
        )?;
        add(
            &mut surface,
            "name",
            "Text",
            json!({ "text": { "@path": "name" } }),
        )?;
        add(
            &mut surface,
            "amount",
            "Text",
            json!({ "text": { "@path": "amount" } }),
        )?;
        add(
            &mut surface,
            "field",
            "TextField",
            json!({ "label": "Note", "value": { "@path": "/note" } }),
        )?;
        add(
            &mut surface,
            "button",
            "Button",
            json!({ "child": "send", "action": { "event": { "name": "send" } } }),
        )?;
        add(&mut surface, "send", "Text", json!({ "text": "Send" }))?;
        let data: Vec<Value> = (0..rows)
            .map(|row| json!({ "name": format!("Order {row}"), "amount": row * 3 }))
            .collect();
        surface
            .data("/", json!({ "rows": data, "note": "" }))
            .map_err(|problems| problems[0].to_string())?;

        let html = render(&surface, &views, &page)?;
        let (all, block) = (
            html.as_str(),
            html.as_str().rfind("<script").unwrap_or_default(),
        );
        let mut fastest = None;
        for _ in 0..200 {
            let started = Instant::now();
            let again = render(&surface, &views, &page)?;
            let took = started.elapsed();
            assert_eq!(again.as_str().len(), all.len());
            fastest = Some(fastest.map_or(took, |fastest: std::time::Duration| fastest.min(took)));
        }
        let components = 6 + 3 * rows;
        println!(
            "| {components} | {} | {} | {:?} |",
            block,
            all.len() - block,
            fastest.unwrap_or_default()
        );
    }
    Ok(())
}
