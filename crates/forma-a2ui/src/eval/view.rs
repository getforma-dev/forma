//! What a view is given: each value in its declared type (`packages/a2ui/src/renderer/values.ts`), and the values that
//! are worked out from the others (docs/design/agent-ui/DEFINITION.md, sections 7 and 8).

use std::collections::{BTreeMap, HashMap, HashSet};
use std::fmt;

use serde_json::{Map, Value};

use super::value::{double, json_number, units, View};
use super::{Budget, Outcome, Resolved};

/// The declared type of a setting, or of what is in one.
#[non_exhaustive]
pub enum Kind {
    /// The text of any value.
    Text,
    /// A text that has to pass, such as an address of a server that the page takes media from.
    TextThat(Box<dyn Fn(&str) -> bool + Send + Sync>),
    /// A number, or a text that is one.
    Number,
    /// A whole one.
    Integer,
    /// The truth of any value.
    Boolean,
    /// One of these texts, numbers or booleans.
    Choice(Vec<Value>),
    /// Plain values of one type. What does not fit is left out.
    List(Box<Kind>),
    /// Objects, each with the field that tells them apart. Without one a row is known by its position, as `key`. An
    /// entry that is no object, has no key or repeats one is left out.
    Rows {
        /// The name of that field.
        key: Option<String>,
        /// All fields, that one included.
        fields: Vec<Field>,
    },
    /// One object, which is always there.
    Object(Vec<Field>),
    /// A child position. It holds no value: whoever draws reads it from the component.
    Child,
}

impl fmt::Debug for Kind {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::Text => formatter.write_str("Text"),
            Self::TextThat(_) => formatter.write_str("TextThat"),
            Self::Number => formatter.write_str("Number"),
            Self::Integer => formatter.write_str("Integer"),
            Self::Boolean => formatter.write_str("Boolean"),
            Self::Choice(values) => formatter.debug_tuple("Choice").field(values).finish(),
            Self::List(item) => formatter.debug_tuple("List").field(item).finish(),
            Self::Rows { key, fields } => formatter
                .debug_struct("Rows")
                .field("key", key)
                .field("fields", fields)
                .finish(),
            Self::Object(fields) => formatter.debug_tuple("Object").field(fields).finish(),
            Self::Child => formatter.write_str("Child"),
        }
    }
}

/// A named value and its type.
#[derive(Debug)]
#[allow(clippy::exhaustive_structs)] // it is written out by whoever reads a catalog
pub struct Field {
    /// Its name.
    pub name: String,
    /// Its type.
    pub kind: Kind,
    /// What stands in for a value that is absent or of another type.
    pub default: Option<Value>,
}

/// A resolved value in its declared type. `None` is absent: nothing is made up, so a number that is none is a blank.
///
/// Rows are objects with their key first, and an absent field is left out of them. After the [`Budget`] is spent
/// everything is absent, and the drawing must not be used.
#[must_use]
pub fn fit(value: &Resolved<'_>, field: &Field, budget: &Budget) -> Option<Value> {
    read(value.view(), field, budget, &mut Places::default())
        .ok()
        .flatten()
}

/// As [`fit`], and it also tells what names the components of each child position inside the value: the way there
/// from the setting, such as `tabs/0/child`, and what the component holds at that place. The value has the way there
/// too, where [`fit`] has nothing.
#[cfg(feature = "ssr")]
pub(crate) fn fit_with_children(
    value: &Resolved<'_>,
    field: &Field,
    budget: &Budget,
) -> (Option<Value>, Vec<(String, Value)>) {
    let mut places = Places {
        way: field.name.clone(),
        found: Some(Vec::new()),
    };
    let fitted = read(value.view(), field, budget, &mut places)
        .ok()
        .flatten();
    (fitted, places.found.unwrap_or_default())
}

/// Where in a setting a value is read, for whoever asked about its child positions.
#[derive(Default)]
struct Places {
    way: String,
    found: Option<Vec<(String, Value)>>,
}

impl Places {
    /// Runs `read` one step further in: a row by its key, or a field by its name.
    fn inside<T>(&mut self, step: &str, read: impl FnOnce(&mut Self) -> T) -> T {
        if self.found.is_none() {
            return read(self);
        }
        let length = self.way.len();
        self.way.push('/');
        self.way.push_str(step);
        let result = read(self);
        self.way.truncate(length);
        result
    }
}

fn read(
    value: View<'_>,
    field: &Field,
    budget: &Budget,
    places: &mut Places,
) -> Outcome<Option<Value>> {
    let fallback = || {
        let is_boolean = matches!(field.kind, Kind::Boolean);
        field
            .default
            .clone()
            .or(is_boolean.then_some(Value::Bool(false)))
    };
    // A list and an object are there also when nothing is.
    let is_whole = matches!(
        field.kind,
        Kind::List(_) | Kind::Rows { .. } | Kind::Object(_)
    );
    if value.is_absent() && !is_whole {
        return Ok(fallback());
    }
    Ok(convert(value, &field.kind, budget, places)?.or_else(fallback))
}

fn convert(
    value: View<'_>,
    kind: &Kind,
    budget: &Budget,
    places: &mut Places,
) -> Outcome<Option<Value>> {
    Ok(match kind {
        Kind::Text | Kind::TextThat(_) => {
            budget.hand_on(0)?;
            let text = value.text();
            budget.hand_on(units(&text))?;
            let passes = match kind {
                Kind::TextThat(passes) => passes(&text),
                _ => true,
            };
            passes.then(|| Value::from(text))
        }
        Kind::Number | Kind::Integer => {
            // Each row may read the same long text, to find that it is no number.
            if let Some(text) = value.as_str() {
                budget.hand_on(0)?;
                budget.hand_on(units(text))?;
            }
            let number = value.number();
            let fits = if matches!(kind, Kind::Integer) {
                number.fract() == 0.0
            } else {
                !number.is_nan()
            };
            fits.then(|| json_number(number))
        }
        Kind::Boolean => Some(Value::from(value.truth())),
        Kind::Choice(values) => values.iter().find(|each| is_same(each, value)).cloned(),
        Kind::List(item) => {
            let mut items = Vec::new();
            for index in 0..entries(value, budget)? {
                let entry = value.entry(index);
                // A boolean that is bound to a place where nothing is counts as false, as a setting would. A null does not.
                let is_false = matches!((entry, &**item), (View::Nothing, Kind::Boolean));
                if is_false || !entry.is_absent() {
                    items.extend(convert(entry, item, budget, places)?);
                }
            }
            Some(Value::from(items))
        }
        Kind::Rows { key, fields } => Some(rows(value, key.as_deref(), fields, budget, places)?),
        Kind::Object(fields) => {
            let mut object = Map::new();
            members(value, fields, None, budget, places, &mut object)?;
            Some(Value::Object(object))
        }
        // Whoever asked about the child positions gets the way there in the place of a value, to find it by.
        Kind::Child => places.found.as_mut().map(|found| {
            found.push((places.way.clone(), value.to_json()));
            Value::from(places.way.as_str())
        }),
    })
}

/// How many entries there are to look at. Each counts as a character at least, because every row of a template may read
/// the same long list of numbers.
fn entries(value: View<'_>, budget: &Budget) -> Outcome<usize> {
    let length = value.length().unwrap_or(0);
    budget.look_at(length)?;
    budget.hand_on(length)?;
    Ok(length)
}

fn rows(
    value: View<'_>,
    key: Option<&str>,
    fields: &[Field],
    budget: &Budget,
    places: &mut Places,
) -> Outcome<Value> {
    let length = entries(value, budget)?;
    budget.add_rows(length)?;
    let named = fields.iter().find(|field| Some(field.name.as_str()) == key);
    let mut known = HashSet::new();
    let mut rows = Vec::new();
    for index in 0..length {
        let entry = value.entry(index);
        if !entry.is_object() {
            continue;
        }
        let id = match (key, named) {
            (None, _) => Some(Value::from(index.to_string())),
            (Some(name), Some(field)) => {
                read(entry.member(name), field, budget, &mut Places::default())?
            }
            (Some(_), None) => None,
        };
        let name = id.as_ref().map(|id| View::Json(id).text().into_owned());
        let Some((id, name)) = id.zip(name).filter(|(_, name)| known.insert(name.clone())) else {
            continue;
        };
        let mut row = Map::new();
        row.insert(key.unwrap_or("key").to_owned(), id);
        places.inside(&name, |places| {
            members(entry, fields, key, budget, places, &mut row)
        })?;
        rows.push(Value::Object(row));
    }
    Ok(Value::from(rows))
}

/// Adds the fields of an object, but for the key of a row.
fn members(
    value: View<'_>,
    fields: &[Field],
    key: Option<&str>,
    budget: &Budget,
    places: &mut Places,
    into: &mut Map<String, Value>,
) -> Outcome<()> {
    let fields = || {
        fields
            .iter()
            .filter(|field| Some(field.name.as_str()) != key)
    };
    // Each is brought to its type, whether the entry has it or not.
    budget.look_at(fields().count())?;
    for field in fields() {
        let member = places.inside(&field.name, |places| {
            read(value.member(&field.name), field, budget, places)
        })?;
        if let Some(member) = member {
            into.insert(field.name.clone(), member);
        }
    }
    Ok(())
}

/// `===`, for a text, a number or a boolean.
fn is_same(one: &Value, value: View<'_>) -> bool {
    match (one, value) {
        (Value::Number(one), View::Json(Value::Number(other))) => double(one) == double(other),
        (_, View::Json(other)) => one == other,
        _ => false,
    }
}

/// Adds to the props of a view what is not a setting: its states with their first values, and its derived values.
///
/// `notes` is the entry of the component in `server.json`: `keys`, `state` and `derive`. `props` are its settings, as
/// [`fit`] gives them.
///
/// | Rule | Its value |
/// |---|---|
/// | `keyIn` | Whether the key of the row is the setting, or is in it. A state has its first value |
/// | `when` | The result for the value that a setting, a state or a field of the row has. Without a value it is absent |
/// | `inPage` | Its first value: the rest takes the page. One that is what a check says, `missing`, is left out: who draws works out the checks |
pub fn derive(notes: &Value, props: &mut Map<String, Value>) {
    let part = |name: &str| notes.get(name).and_then(Value::as_object);
    let state = part("state");
    for (name, first) in state.into_iter().flatten() {
        props.insert(name.clone(), first.clone());
    }
    let mut lists: BTreeMap<&str, HashMap<&str, &Value>> = BTreeMap::new();
    for (target, rule) in part("derive").into_iter().flatten() {
        let (list, name) = target.rsplit_once('.').unwrap_or(("", target));
        lists.entry(list).or_default().insert(name, rule);
    }
    for (list, rules) in lists {
        let key = part("keys").and_then(|keys| keys.get(list)?.as_str());
        let key = key.filter(|key| *key != "@index").unwrap_or("key");
        let chosen = rules.iter().filter_map(|(name, rule)| {
            let setting = rule.get("keyIn")?.as_str()?;
            Some((*name, chosen(props.get(setting))))
        });
        let scope = Rules {
            chosen: chosen.collect(),
            rules: &rules,
            list,
            key,
        };
        if list.is_empty() {
            let derived = scope.derived(&Map::new(), props);
            props.extend(derived);
            continue;
        }
        let way: Vec<&str> = list.split('.').collect();
        let [name, way @ ..] = way.as_slice() else {
            continue;
        };
        // Out of the props for as long as it is written. No rule of a list reads the list itself.
        if let Some(mut rows) = props.remove(*name) {
            each_row(&mut rows, way, &mut |row| {
                let derived = scope.derived(row, props);
                row.extend(derived);
            });
            props.insert((*name).to_owned(), rows);
        }
    }
}

/// The keys that a `keyIn` finds chosen. The page lets a state that names no row count as its first value. Here it has
/// that value.
fn chosen(setting: Option<&Value>) -> HashSet<String> {
    let text = |value: &Value| value.as_str().map(str::to_owned);
    match setting {
        Some(Value::Array(keys)) => keys.iter().filter_map(text).collect(),
        setting => setting.and_then(text).into_iter().collect(),
    }
}

/// Runs `write` for each row of a list inside `value`. `way` leads there through the fields of rows and objects.
fn each_row(value: &mut Value, way: &[&str], write: &mut dyn FnMut(&mut Map<String, Value>)) {
    match (value, way) {
        (Value::Array(rows), []) => rows
            .iter_mut()
            .filter_map(Value::as_object_mut)
            .for_each(write),
        (Value::Array(rows), way) => rows.iter_mut().for_each(|row| each_row(row, way, write)),
        (Value::Object(object), [name, way @ ..]) => {
            if let Some(inside) = object.get_mut(*name) {
                each_row(inside, way, write);
            }
        }
        _ => {}
    }
}

/// The rules for the rows of one list, or for the component when that is "".
struct Rules<'r> {
    rules: &'r HashMap<&'r str, &'r Value>,
    chosen: HashMap<&'r str, HashSet<String>>,
    list: &'r str,
    key: &'r str,
}

impl Rules<'_> {
    fn derived(
        &self,
        row: &Map<String, Value>,
        props: &Map<String, Value>,
    ) -> Vec<(String, Value)> {
        let named = self.rules.iter();
        let values = named.filter_map(|(name, rule)| {
            let value = self.value(name, rule, row, props, 0)?;
            Some(((*name).to_owned(), value))
        });
        values.collect()
    }

    /// `depth` counts the derived values that are read on the way. The generator lets a rule read earlier ones only, and
    /// notes that do not hold to that end here.
    fn value(
        &self,
        name: &str,
        rule: &Value,
        row: &Map<String, Value>,
        props: &Map<String, Value>,
        depth: usize,
    ) -> Option<Value> {
        if let Some(chosen) = self.chosen.get(name) {
            let key = row.get(self.key).and_then(Value::as_str);
            return Some(Value::from(key.is_some_and(|key| chosen.contains(key))));
        }
        let mut result = rule;
        while let Some(subject) = result.get("when").and_then(Value::as_str) {
            let own = subject
                .strip_prefix(self.list)
                .and_then(|rest| rest.strip_prefix('.'));
            let subject = match own.filter(|_| !self.list.is_empty()) {
                None => props.get(subject).cloned(),
                Some(own) => match (row.get(own), self.rules.get(own)) {
                    (Some(value), _) => Some(value.clone()),
                    (None, Some(rule)) if depth < self.rules.len() => {
                        self.value(own, rule, row, props, depth + 1)
                    }
                    _ => None,
                },
            }?;
            result = result
                .get("cases")?
                .get(View::Json(&subject).text().as_ref())?;
        }
        let first = result.get("inPage").unwrap_or(result);
        (!first.is_object()).then(|| first.clone())
    }
}
