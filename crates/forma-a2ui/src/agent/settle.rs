//! Takes a page from the surface it shows to the one it should show, when the two are not the same.
//!
//! A drawing that arrives in parts is on the page before it is judged as a whole. When the judged screen is
//! another one, or there is none, this says what to send.

use std::collections::BTreeSet;

use serde_json::{json, Map, Value};

use crate::surface::message;
use crate::validate::SurfaceState;
use crate::{Problem, Validator};

/// The messages that take the surface on `page` to `to`, and `page` after them. `None` is no surface.
///
/// What the page shows is kept when the other surface has every component of it: then only the components
/// that differ are sent, and the data if it differs. Else the surface is deleted and created again, as the
/// bridge does with a full paint, because no message can take a component away. What a person typed into the
/// surface is lost with the data either way.
///
/// # Errors
///
/// When the page did not take a message, with the messages it took before that one. It does not happen for a
/// surface that a `Validator` holds, and it is reported and not hidden if it does.
pub(super) fn settle(
    page: &mut Validator,
    id: &str,
    to: Option<&SurfaceState>,
    returns_data: bool,
) -> (Vec<Value>, Result<(), Vec<Problem>>) {
    if same(page.surface(id), to) {
        return (Vec::new(), Ok(()));
    }
    let deletion = message("deleteSurface", json!({ "surfaceId": id }));
    let Some(to) = to else {
        return send(page, vec![deletion]);
    };
    if let Some(changes) = page.surface(id).and_then(|shown| changes(id, shown, to)) {
        let mut kept = page.clone();
        let taken = changes.iter().all(|change| kept.check(change).is_ok());
        if taken && same(kept.surface(id), Some(to)) {
            *page = kept;
            return (changes, Ok(()));
        }
    }
    let mut anew: Vec<Value> = page.surface(id).map(|_| deletion).into_iter().collect();
    anew.push(creation(id, to, returns_data));
    send(page, anew)
}

/// Whether two surfaces hold the same components and the same data.
pub(super) fn same(one: Option<&SurfaceState>, other: Option<&SurfaceState>) -> bool {
    let (Some(one), Some(other)) = (one, other) else {
        return one.is_none() && other.is_none();
    };
    let ids = |surface: &SurfaceState| surface.component_ids().map(str::to_owned).collect();
    let (here, there): (BTreeSet<String>, BTreeSet<String>) = (ids(one), ids(other));
    one.catalog_id() == other.catalog_id()
        && here == there
        && here
            .iter()
            .all(|id| one.component(id) == other.component(id))
        && one.data() == other.data()
}

/// What changes a surface into another one that has all of its components.
fn changes(id: &str, shown: &SurfaceState, to: &SurfaceState) -> Option<Vec<Value>> {
    let stays = |id: &str| to.component(id).is_some();
    if shown.catalog_id() != to.catalog_id() || !shown.component_ids().all(stays) {
        return None;
    }
    let mut ids: Vec<&str> = to.component_ids().collect();
    ids.sort_unstable();
    ids.retain(|id| shown.component(id) != to.component(id));
    let components: Vec<&Value> = ids.into_iter().filter_map(|id| to.component(id)).collect();
    let mut changes = Vec::new();
    if !components.is_empty() {
        let body = json!({ "surfaceId": id, "components": components });
        changes.push(message("updateComponents", body));
    }
    if shown.data() != to.data() {
        // Without a path it is written whole, which is the one way to take a member away.
        let body = json!({ "surfaceId": id, "value": to.data() });
        changes.push(message("updateDataModel", body));
    }
    Some(changes)
}

/// The surface as one message, as the kit creates one: with its catalog, and with `sendDataModel` if the
/// application asked for that.
fn creation(id: &str, surface: &SurfaceState, returns_data: bool) -> Value {
    let mut ids: Vec<&str> = surface.component_ids().collect();
    ids.sort_unstable();
    let components: Vec<&Value> = ids
        .into_iter()
        .filter_map(|id| surface.component(id))
        .collect();
    let mut body = Map::new();
    body.insert("surfaceId".to_owned(), json!(id));
    if let Some(catalog) = surface.catalog_id() {
        body.insert("catalogId".to_owned(), json!(catalog));
    }
    if returns_data {
        body.insert("sendDataModel".to_owned(), json!(true));
    }
    body.insert("components".to_owned(), json!(components));
    body.insert("dataModel".to_owned(), surface.data());
    message("createSurface", body.into())
}

/// The messages that the page took, up to the first that it did not.
fn send(page: &mut Validator, messages: Vec<Value>) -> (Vec<Value>, Result<(), Vec<Problem>>) {
    let mut sent = Vec::new();
    for message in messages {
        if let Err(problems) = page.check(&message) {
            return (sent, Err(problems));
        }
        sent.push(message);
    }
    (sent, Ok(()))
}
