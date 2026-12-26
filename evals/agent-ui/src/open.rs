//! A surface laid open: what a person can get to, all at once and with every value worked out, so that a server draws
//! what a page in English shows.
//!
//! | In the surface | Laid open |
//! |---|---|
//! | `Tabs` | Every tab, one under the other, each under its title |
//! | `Modal` | What opens it, and under it what it holds |
//! | The template of a list | Its component once for each row, each with an id of its own |
//! | A path inside a row | The whole path |
//! | `formatNumber`, `formatCurrency`, `formatDate`, `pluralize` and `formatString` | The text that a page writes |
//!
//! A component of a second catalog stands as it is, with its `@catalogId`: a `Table` or a `Figure` of the catalog
//! "Forma Data" is read from what the server writes for it, in `screen.rs`.

use std::sync::Arc;

use forma_a2ui::eval::{
    evaluate_checks, parse_template, resolve_dynamic, Budget, Evaluation, Part, Resolved,
};
use forma_a2ui::{pointer, references, Catalog, Scope, SurfaceState};
use serde_json::{json, Map, Value};

use super::format;

/// The settings in which a control writes what a person enters, in the two catalogs.
const WRITTEN: [&str; 4] = ["value", "on", "chosen", "selected"];

/// A rule of `@checks` on the surface.
struct Rule {
    /// What it says now, if it fails now.
    now: Option<String>,
    /// What it says when it fails.
    message: String,
    /// The paths that its condition reads.
    reads: Vec<String>,
}

pub struct Open {
    /// The root first, and each parent before its children.
    pub components: Vec<Value>,
    rules: Vec<Rule>,
    data: Value,
    /// The catalogs of the page, and the id of the surface's own.
    catalogs: Vec<Arc<Catalog>>,
    default: String,
}

/// Where a component is drawn: at the top, or in a row of a list.
#[derive(Clone)]
struct Row {
    /// What a relative path continues.
    path: String,
    index: Option<usize>,
    /// What the ids of this row end with.
    ending: String,
}

impl Row {
    fn whole(&self, path: &str) -> String {
        match path {
            _ if path.starts_with('/') => path.to_owned(),
            "" | "." => self.path.clone(),
            _ => format!("{}/{path}", self.path.trim_end_matches('/')),
        }
    }
}

impl Open {
    pub fn of(surface: &SurfaceState, catalogs: &[Arc<Catalog>]) -> Self {
        let mut open = Self {
            components: Vec::new(),
            rules: Vec::new(),
            data: surface.data(),
            catalogs: catalogs.to_vec(),
            default: surface.catalog_id().unwrap_or_default().to_owned(),
        };
        let top = Row {
            path: "/".to_owned(),
            index: None,
            ending: String::new(),
        };
        let mut rows = 0;
        open.lay(surface, "root", &top, &mut rows);
        open
    }

    /// Lays a component and everything below it. The validator took the surface, so the tree ends.
    fn lay(&mut self, surface: &SurfaceState, id: &str, row: &Row, rows: &mut usize) {
        let Some(sent) = surface.component(id) else {
            return;
        };
        let named = references(sent, &Scope::new(&self.catalogs, Some(&self.default)));
        let mut component = self.written(sent, row);
        component["id"] = json!(format!("{id}{}", row.ending));
        let mut below = Vec::new();
        for child in named {
            let Some(list) = &child.template else {
                if let Some(place) = component.pointer_mut(&child.path) {
                    *place = json!(format!("{}{}", child.component_id, row.ending));
                }
                below.push((child.component_id, row.clone()));
                continue;
            };
            let list = row.whole(list);
            let length = self.at(&list).and_then(Value::as_array).map_or(0, Vec::len);
            let mut ids = Vec::new();
            for index in 0..length {
                *rows += 1;
                let row = Row {
                    path: format!("{}/{index}", list.trim_end_matches('/')),
                    index: Some(index),
                    ending: format!("__{rows}"),
                };
                ids.push(format!("{}{}", child.component_id, row.ending));
                below.push((child.component_id.clone(), row));
            }
            // The path is that of the id inside the template, which gives way to the list of its rows.
            let template = child.path.rsplit_once('/').map_or("", |(holder, _)| holder);
            if let Some(place) = component.pointer_mut(template) {
                *place = json!(ids);
            }
        }
        for rule in sent["@checks"].as_array().into_iter().flatten() {
            self.rule(rule, row);
        }
        self.stand(component);
        for (id, row) in below {
            self.lay(surface, &id, &row, rows);
        }
    }

    /// Adds a component, a dialog or tabs as a column.
    fn stand(&mut self, component: Value) {
        let id = component["id"].clone();
        let mut column = |children: Vec<Value>| {
            let children = json!({ "id": id, "component": "Column", "children": children });
            self.components.push(children);
        };
        match component["component"].as_str() {
            Some("Modal") => {
                column(vec![
                    component["trigger"].clone(),
                    component["content"].clone(),
                ]);
            }
            Some("Tabs") => {
                let tabs = component["tabs"].as_array().into_iter().flatten();
                let title = |at: usize| json!(format!("{}__title_{at}", id.as_str().unwrap_or("")));
                let tabs: Vec<(Value, &Value)> =
                    tabs.enumerate().map(|(at, tab)| (title(at), tab)).collect();
                let both = tabs
                    .iter()
                    .flat_map(|(title, tab)| [title.clone(), tab["child"].clone()]);
                column(both.collect());
                self.components.extend(tabs.iter().map(
                    |(id, tab)| json!({ "id": id, "component": "Text", "text": tab["title"] }),
                ));
            }
            _ => self.components.push(component),
        }
    }

    fn rule(&mut self, rule: &Value, row: &Row) {
        let judged = json!([self.written(rule, row)]);
        let now = self.evaluated(|evaluation| {
            let results = evaluate_checks(&judged, evaluation).validation_results;
            let first = results.into_iter().next();
            first.map(|result| result.message.unwrap_or_default().into_owned())
        });
        let mut reads = Vec::new();
        paths(&rule["condition"], row, &mut reads);
        self.rules.push(Rule {
            now,
            message: rule["message"].as_str().unwrap_or_default().to_owned(),
            reads,
        });
    }

    /// What the rules say that fail now, or that can fail because they read what one of these components writes. A rule
    /// that no person can break says nothing to anybody.
    pub fn said(&self, controls: &[&str]) -> Vec<String> {
        let drawn = self.components.iter();
        let mut entered: Vec<&str> = Vec::new();
        for control in drawn.filter(|one| controls.contains(&one["id"].as_str().unwrap_or(""))) {
            entered.extend(
                WRITTEN
                    .iter()
                    .filter_map(|name| control[name]["@path"].as_str()),
            );
        }
        let written = |path: &String| {
            let mut entered = entered.iter();
            entered.any(|entered| {
                let inside = path.strip_prefix(entered);
                inside.is_some_and(|rest| rest.is_empty() || rest.starts_with('/'))
            })
        };
        let said = self.rules.iter().filter_map(|rule| match &rule.now {
            Some(now) => Some(now.clone()),
            None => rule.reads.iter().any(written).then(|| rule.message.clone()),
        });
        said.collect()
    }

    /// The data at a whole path.
    fn at(&self, path: &str) -> Option<&Value> {
        pointer::parse(path)
            .ok()?
            .iter()
            .try_fold(&self.data, |at, name| match at {
                Value::Array(items) => items.get(name.parse::<usize>().ok()?),
                at => at.get(name),
            })
    }

    fn evaluated<T>(&self, work: impl FnOnce(&Evaluation<'_>) -> T) -> T {
        work(&Evaluation {
            data: &self.data,
            catalogs: Scope::new(&self.catalogs, Some(&self.default)),
            path: "/",
            index: None,
            budget: &Budget::new(),
        })
    }

    /// What a value of a component that was laid stands for. `null` for a path that leads nowhere.
    pub fn value(&self, value: &Value) -> Value {
        self.evaluated(|evaluation| resolve_dynamic(value, evaluation).to_json())
    }

    /// A value as it is sent, with whole paths, and with the text in the place of each call that writes one.
    fn written(&self, value: &Value, row: &Row) -> Value {
        match value {
            Value::Array(items) => items.iter().map(|item| self.written(item, row)).collect(),
            Value::Object(members) => {
                if let Some(path) = members.get("@path").and_then(Value::as_str) {
                    return json!({ "@path": row.whole(path) });
                }
                let name = members.get("@call").and_then(Value::as_str);
                let text = name.and_then(|name| self.text(name, value, row));
                if let Some(text) = text {
                    return Value::String(text);
                }
                self.members(members, row)
            }
            other => other.clone(),
        }
    }

    fn members(&self, members: &Map<String, Value>, row: &Row) -> Value {
        let written = |(name, value): (&String, &Value)| {
            let written = match value {
                // A press makes this call, and shows nothing of what it returns.
                Value::Object(call) if name == "functionCall" => self.members(call, row),
                value => self.written(value, row),
            };
            (name.clone(), written)
        };
        Value::Object(members.iter().map(written).collect())
    }

    /// The text that a page writes for a call. Nothing for a call that writes none, and an empty one when it fails.
    fn text(&self, name: &str, call: &Value, row: &Row) -> Option<String> {
        let argument = |name: &str| self.value(&self.written(&call["args"][name], row));
        let words = |name: &str| text_of(&argument(name));
        let grouping = || argument("grouping") != json!(false);
        let written = match name {
            "@index" => row.index.map(|index| {
                let offset = argument("offset").as_f64().unwrap_or(0.0);
                #[allow(clippy::cast_precision_loss)] // the rows of a list on a screen
                text_of(&json!(index as f64 + offset))
            }),
            "formatString" => parse_template(&words("value")).ok().map(|parts| {
                let part = |part: &Part| text_of(&self.value(&self.written(&json_of(part), row)));
                parts.iter().map(part).collect()
            }),
            "formatNumber" => number_of(&argument("value"))
                .and_then(|value| format::number(value, argument("decimals").as_f64(), grouping())),
            "formatCurrency" => number_of(&argument("value")).and_then(|value| {
                let decimals = argument("decimals").as_f64();
                format::currency(value, &words("currency"), decimals, grouping())
            }),
            "formatDate" => format::date(&argument("value"), &words("format")),
            "pluralize" => {
                let number = number_of(&argument("value"));
                // 0, 1 and 2 pick their form by the number. English has the form `one` for -1 too, and `other` for the rest.
                let forms = [("zero", 0.0), ("one", 1.0), ("one", -1.0), ("two", 2.0)];
                let form = forms.iter().find(|(_, value)| Some(*value) == number);
                let form = form.map(|(name, _)| argument(name));
                let form = form.filter(|form| !form.is_null());
                Some(text_of(&form.unwrap_or_else(|| argument("other"))))
            }
            _ => return None,
        };
        Some(written.unwrap_or_default())
    }
}

fn text_of(value: &Value) -> String {
    Resolved::Json(value).to_text().into_owned()
}

/// A number, or the text of one.
fn number_of(value: &Value) -> Option<f64> {
    let written = value.as_str().and_then(|text| text.trim().parse().ok());
    value
        .as_f64()
        .or(written)
        .filter(|number| number.is_finite())
}

/// A part of a template as a component writes it.
fn json_of(part: &Part) -> Value {
    match part {
        Part::Null => Value::Null,
        Part::Bool(value) => json!(value),
        Part::Number(value) => json!(value),
        Part::Text(text) => json!(text),
        Part::Path(path) => json!({ "@path": path }),
        Part::Call(name, arguments) => {
            let arguments = arguments.iter();
            let arguments = arguments.map(|(name, part)| (name.clone(), json_of(part)));
            json!({ "@call": name, "args": Value::Object(arguments.collect::<Map<_, _>>()) })
        }
    }
}

/// Every path that a value reads, whole.
fn paths(value: &Value, row: &Row, into: &mut Vec<String>) {
    match value {
        Value::Array(items) => items.iter().for_each(|item| paths(item, row, into)),
        Value::Object(members) => {
            if let Some(path) = members.get("@path").and_then(Value::as_str) {
                into.push(row.whole(path));
            }
            let template = &value["args"]["value"];
            if value["@call"] == "formatString" {
                let parts = parse_template(template.as_str().unwrap_or_default());
                let parts = parts.unwrap_or_default();
                parts
                    .iter()
                    .for_each(|part| paths(&json_of(part), row, into));
            }
            members.values().for_each(|member| paths(member, row, into));
        }
        _ => {}
    }
}
