//! What a log line says of the components of a drawing: the names of the catalogs, and nothing
//! that a model made up or a person said.

use std::collections::{BTreeMap, BTreeSet};

use serde_json::Value;

use super::catalogs::Source;
use super::tool::settings;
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
