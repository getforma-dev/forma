//! Draws an arrangement that is written down as JSON: what a server does for
//! each request with components it loaded when it started.
//!
//! ```json
//! { "views": { "card": { "module": "card.ir", "positions": ["child"] } },
//!   "children": [ { "view": "card", "key": "card:1", "slots": {},
//!                   "attributes": [["data-id", "1"]],
//!                   "children": { "child": [] } } ] }
//! ```
//!
//! A position is named as the component's source names it: `child`, or
//! `tabs.child` for the `child` of each row of `tabs`. Under a position in a
//! row, the components are listed for each value that the rows hold there.

use forma_ir::{
    json_to_slot_value, text_slots, walk_children, ArrangementLimits, ChildPosition, Children,
    Component, IrError, IrModule, SlotData, WalkFailure, WalkOutput,
};
use serde_json::Value;
use std::collections::HashMap;
use std::path::Path;

/// A component as the server knows it before it listens.
pub(crate) struct View {
    module: IrModule,
    /// The slot of each child position, with the name of the position.
    positions: Vec<(u16, String)>,
}

impl View {
    /// Reads a compiled component and finds the slots of the positions that
    /// `positions` names.
    pub(crate) fn load(bytes: &[u8], positions: &[&str]) -> Result<Self, String> {
        let module = IrModule::parse(bytes).map_err(|error| error.to_string())?;
        let places = text_slots(&module).map_err(|error| error.to_string())?;
        let mut found = Vec::new();
        for name in positions {
            let mut slots = places
                .iter()
                .filter(|place| place.source.join(".") == *name)
                .map(|place| place.slot_id);
            match (slots.next(), slots.next()) {
                (Some(slot), None) => found.push((slot, (*name).to_string())),
                (None, _) => return Err(format!("no text is written from `{name}`")),
                (Some(_), Some(_)) => return Err(format!("`{name}` is written twice")),
            }
        }
        Ok(View {
            module,
            positions: found,
        })
    }
}

/// The views that an arrangement declares, read from `folder`.
pub(crate) fn load_views(
    arrangement: &Value,
    folder: &Path,
) -> Result<HashMap<String, View>, String> {
    let declared = arrangement["views"].as_object().ok_or("no `views`")?;
    let mut views = HashMap::new();
    for (name, view) in declared {
        let file = view["module"].as_str().ok_or("a view names its module")?;
        let bytes = std::fs::read(folder.join(file)).map_err(|error| format!("{file}: {error}"))?;
        let positions: Vec<&str> = view["positions"]
            .as_array()
            .map(|names| names.iter().filter_map(Value::as_str).collect())
            .unwrap_or_default();
        let view = View::load(&bytes, &positions).map_err(|error| format!("{name}: {error}"))?;
        views.insert(name.clone(), view);
    }
    Ok(views)
}

/// Draws the arrangement: its outermost child position and all inside it.
pub(crate) fn render(
    arrangement: &Value,
    views: &HashMap<String, View>,
    limits: ArrangementLimits,
) -> Result<WalkOutput, WalkFailure> {
    walk_children(limits, |root| {
        place_all(&arrangement["children"], views, root)
    })
}

fn place_all(
    nodes: &Value,
    views: &HashMap<String, View>,
    into: &mut Children<'_>,
) -> Result<(), IrError> {
    for node in nodes.as_array().map(Vec::as_slice).unwrap_or_default() {
        place(node, views, into)?;
    }
    Ok(())
}

fn pairs(value: &Value) -> Vec<(&str, &str)> {
    let pairs = value.as_array().map(Vec::as_slice).unwrap_or_default();
    pairs
        .iter()
        .filter_map(|pair| Some((pair.get(0)?.as_str()?, pair.get(1)?.as_str()?)))
        .collect()
}

/// One component, and through `fill` the components in its child positions.
fn place(
    node: &Value,
    views: &HashMap<String, View>,
    into: &mut Children<'_>,
) -> Result<(), IrError> {
    // An arrangement that names no view is a fault of the example's input.
    let name = node["view"].as_str().unwrap_or_default();
    let view = views
        .get(name)
        .ok_or_else(|| IrError::InvalidName(name.to_string()))?;

    let mut slots = SlotData::new_from_defaults(&view.module.slots);
    for (slot, value) in node["slots"].as_object().into_iter().flatten() {
        if let Some(id) = view.module.slot_id_by_name(slot) {
            slots.set(id, json_to_slot_value(value));
        }
    }
    let attributes = pairs(&node["attributes"]);
    let marked = pairs(&node["marked"][1]);
    let child_slots: Vec<u16> = view.positions.iter().map(|(slot, _)| *slot).collect();

    let mut component = Component::new(
        &view.module,
        slots,
        node["key"].as_str().unwrap_or_default(),
    );
    component.attributes = &attributes;
    component.child_slots = &child_slots;
    component.marked = node["marked"][0]
        .as_str()
        .map(|mark| (mark, marked.as_slice()));

    into.component(component, &mut |position: ChildPosition<'_>, children| {
        let named = view
            .positions
            .iter()
            .find(|(slot, _)| *slot == position.slot_id);
        let Some((_, name)) = named else {
            return Ok(());
        };
        let here = match &node["children"][name.as_str()] {
            // A position in a row: the components for what this row holds.
            Value::Object(by_value) => by_value.get(&position.value.to_text()),
            listed => Some(listed),
        };
        match here {
            Some(nodes) => place_all(nodes, views, children),
            None => Ok(()),
        }
    })
}
