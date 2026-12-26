//! What a log line says of the components of a drawing: the names of the catalogs and of the application, and nothing
//! that a model made up or a person said.

use std::collections::{BTreeMap, BTreeSet};

use serde_json::{Map, Value};

use super::answer::{bound, is_missing, APP};
use super::catalogs::Source;
use super::shape::quoted;
use super::tool::settings;
use crate::evaluator::MAX_PROBLEMS;
use crate::pointer::{self, join};
use crate::validate::SurfaceState;
use crate::Problem;

/// The component and the setting that a problem is about: `Button.action`. `None` when it is about no component.
///
/// `components` are those of the answer, and `surface` is what the page has. A problem has its place in the one or
/// names a component of the other.
pub(super) fn place(
    problem: &Problem,
    components: Option<&Value>,
    surface: Option<&SurfaceState>,
    sources: &[Source],
) -> Option<String> {
    let path = problem.path.strip_prefix("/components/");
    let mut path = path.unwrap_or_default().split('/');
    let index = path.next().and_then(|index| index.parse::<usize>().ok());
    let named = || {
        let id = problem.component_id.as_deref()?;
        let mut sent = components.and_then(Value::as_array).into_iter().flatten();
        let sent = sent.find(|it| it.get("id").and_then(Value::as_str) == Some(id));
        sent.or_else(|| surface?.component(id))
    };
    let component = index.and_then(|index| components?.get(index));
    let component = component.or_else(named)?;
    let kind = component.get("component").and_then(Value::as_str);
    Some(words(
        kind.unwrap_or_default(),
        path.next(),
        &known(sources),
    ))
}

/// The settings of what a page draws that point at application data that is not there: `Table.data "/app/parcels"`.
///
/// A component of this drawing never does, because its answer would have been refused. One of an earlier drawing does
/// when this one placed less.
pub(super) fn without_data(
    surface: &SurfaceState,
    app: Option<&Value>,
    sources: &[Source],
) -> Vec<String> {
    let mut found = BTreeSet::new();
    for (_, component, _) in surface.drawn() {
        let kind = component.get("component").and_then(Value::as_str);
        for (setting, value) in component.as_object().into_iter().flatten() {
            let mut names = BTreeSet::new();
            missing(value, app, &mut names);
            let place = |name| (kind.unwrap_or_default(), setting.as_str(), name);
            found.extend(names.into_iter().map(place));
        }
    }
    if found.is_empty() {
        return Vec::new();
    }
    let known = known(sources);
    let found = found.into_iter().take(MAX_PROBLEMS);
    let found = found.map(|(kind, setting, name)| {
        let place = words(kind, Some(setting), &known);
        format!("{place} {}", quoted(&name))
    });
    found.collect()
}

/// The name under `/app` of each binding in a value that leads to nothing.
fn missing(value: &Value, app: Option<&Value>, names: &mut BTreeSet<String>) {
    match value {
        Value::Array(items) => items.iter().for_each(|item| missing(item, app, names)),
        Value::Object(members) => {
            names.extend(name_of(members, app));
            members
                .values()
                .for_each(|inner| missing(inner, app, names));
        }
        _ => {}
    }
}

fn name_of(members: &Map<String, Value>, app: Option<&Value>) -> Option<String> {
    let path = bound(members).filter(|path| is_missing(path, app))?;
    let path = pointer::parse(path).ok()?;
    let app = format!("/{APP}");
    Some(path.get(1).map_or(app.clone(), |name| join(&app, name)))
}

/// The settings of each component that the catalogs of a kit have. No two have a component of one name.
type Known<'a> = BTreeMap<&'a str, Option<BTreeSet<String>>>;

fn known(sources: &[Source]) -> Known<'_> {
    sources.iter().flat_map(settings).collect()
}

/// The kind of a component and a setting of it, when a catalog has them. Another name is a model's own, and is not
/// written.
fn words(kind: &str, setting: Option<&str>, known: &Known<'_>) -> String {
    match (known.get(kind), setting) {
        (None, _) => "a component that no catalog has".to_owned(),
        (Some(Some(taken)), Some(setting)) if taken.contains(setting) => {
            format!("{kind}.{setting}")
        }
        (Some(Some(_)), Some(_)) => format!("a setting that {kind} does not take"),
        // One that takes any setting takes a name that a model made up.
        (Some(_), _) => kind.to_owned(),
    }
}
