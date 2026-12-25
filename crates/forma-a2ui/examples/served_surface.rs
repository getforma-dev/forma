//! Writes surfaces as HTML, as the first response of a page has them: `cargo run -p forma-a2ui --features ssr
//! --example served_surface -- <messages.json> <built folder> <catalog.json>... [--origin <origin>]`.
//!
//! `messages.json` holds `{ "entries": [{ "id", "messages" }] }`, as `packages/a2ui/gallery/gallery.json` does, and the
//! built folder is the output of a Forma build with `ssr`: its `manifest.json` names the compiled views of each
//! catalog. It prints one JSON object: for each entry its HTML, or why there is none.

#![allow(clippy::print_stdout)] // it reports to whoever runs it

use std::path::Path;
use std::sync::Arc;

use forma_a2ui::ssr::{render, Page, Views};
use forma_a2ui::{Catalog, Surface};
use serde_json::{json, Map, Value};

fn read(path: &Path) -> Result<Value, Box<dyn std::error::Error>> {
    Ok(serde_json::from_str(&std::fs::read_to_string(path)?)?)
}

fn main() -> Result<(), Box<dyn std::error::Error>> {
    let mut arguments: Vec<String> = std::env::args().skip(1).collect();
    let origin = match arguments.iter().position(|argument| argument == "--origin") {
        Some(at) => arguments
            .drain(at..)
            .nth(1)
            .ok_or("--origin needs an origin")?,
        None => "https://page.test".to_owned(),
    };
    let [entries, built, documents @ ..] = arguments.as_slice() else {
        return Err(
            "usage: served_surface <messages.json> <built folder> <catalog.json>...".into(),
        );
    };
    let built = Path::new(built);
    let manifest = read(&built.join("manifest.json"))?;

    // Before the server listens: each catalog, and the views that the build compiled for it.
    let mut catalogs = Vec::new();
    let mut views = Vec::new();
    for document in documents {
        let catalog = Arc::new(Catalog::from_json(&read(Path::new(document))?)?);
        let listed = &manifest["catalogs"][catalog.id()];
        let mut modules = Vec::new();
        for (name, file) in listed["views"]
            .as_object()
            .ok_or("the manifest has no views for a catalog")?
        {
            let file = built.join(file.as_str().ok_or("a view without a file")?);
            modules.push((name.clone(), std::fs::read(file)?));
        }
        let checked = Views::new(Arc::clone(&catalog), &listed["server"], modules);
        views.push(checked.map_err(|errors| {
            errors
                .iter()
                .map(ToString::to_string)
                .collect::<Vec<_>>()
                .join("\n")
        })?);
        catalogs.push(catalog);
    }

    // What the page of the gallery draws with (`packages/a2ui/gallery/README.md`).
    let page = Page {
        locale: "en-US".to_owned(),
        time_zone: Some("UTC".to_owned()),
        media_origins: vec![origin.clone()],
        label: "Assistant".to_owned(),
        address: Some(format!("{origin}/served")),
    };
    let mut written = Map::new();
    for entry in read(Path::new(entries))?["entries"]
        .as_array()
        .ok_or("no entries")?
    {
        let id = entry["id"].as_str().ok_or("an entry without an id")?;
        let messages = entry["messages"]
            .as_array()
            .map(Vec::as_slice)
            .unwrap_or_default();
        let html = Surface::from_messages(messages, &catalogs)
            .map_err(|problems| {
                problems
                    .iter()
                    .map(ToString::to_string)
                    .collect::<Vec<_>>()
                    .join(" ")
            })
            .and_then(|surface| render(&surface, &views, &page).map_err(|error| error.to_string()));
        written.insert(
            id.to_owned(),
            match html {
                Ok(html) => json!({ "html": html.as_str() }),
                Err(refusal) => json!({ "refused": refusal }),
            },
        );
    }
    println!("{}", Value::Object(written));
    Ok(())
}
