//! Pairs of surfaces that a server could paint one after the other, made from a seed.
//!
//! `tests/diff.rs` applies the difference of each pair in Rust, and `e2e/agent-ui/difference.test.mjs` does it
//! in the browser's engine, through `examples/differences.rs`.

use std::collections::{BTreeMap, BTreeSet};
use std::sync::Arc;

use forma_a2ui::{references, Catalog, Scope, Surface};
use serde_json::{json, Map, Value};

/// The components have the numbers 0 to 15 and name only higher ones, so no cycle comes up. 0 is the root.
const COMPONENTS: usize = 16;
/// Names that need escaping, that look like an index, that have no path, and that a list would refuse.
const NAMES: [&str; 9] = ["rows", "cells", "note", "total", "a/b", "m~n", "0", "", "é"];
const LISTS: [&str; 6] = [
    "/rows",
    "/rows",
    "/total",
    "/a~1b",
    "cells",
    "/rows/1/cells",
];
const PLACES: [&str; 7] = [
    "/total",
    "/note",
    "note",
    "total",
    "/m~0n",
    "",
    "/rows/0/note",
];

/// The generator of Steele, Lea and Flood (`SplitMix64`).
pub struct Random(u64);

impl Random {
    fn next(&mut self) -> u64 {
        self.0 = self.0.wrapping_add(0x9E37_79B9_7F4A_7C15);
        let mut mixed = self.0;
        mixed = (mixed ^ (mixed >> 30)).wrapping_mul(0xBF58_476D_1CE4_E5B9);
        mixed = (mixed ^ (mixed >> 27)).wrapping_mul(0x94D0_49BB_1331_11EB);
        mixed ^ (mixed >> 31)
    }

    fn below(&mut self, end: usize) -> usize {
        usize::try_from(self.next() % end as u64).expect("less than a usize")
    }

    fn chance(&mut self, percent: usize) -> bool {
        self.below(100) < percent
    }

    fn pick<'a, T>(&mut self, all: &'a [T]) -> &'a T {
        &all[self.below(all.len())]
    }

    fn scalar(&mut self) -> Value {
        match self.below(8) {
            0 => json!(null),
            1 => json!(self.chance(50)),
            2 => json!(1.5),
            3 => json!(1.0),
            4 | 5 => json!(self.below(4)),
            6 => json!("a longer text, with \"quotes\" and a line\nbreak"),
            _ => json!(["x", "y", ""][self.below(3)]),
        }
    }

    fn value(&mut self, depth: usize) -> Value {
        match self.below(if depth == 0 { 4 } else { 10 }) {
            0..=3 => self.scalar(),
            4..=6 => {
                let length = self.below(6);
                (0..length).map(|_| self.value(depth - 1)).collect()
            }
            _ => self.object(depth - 1),
        }
    }

    fn object(&mut self, depth: usize) -> Value {
        let mut object = Map::new();
        for _ in 0..self.below(5) {
            let name = *self.pick(&NAMES);
            object.insert(name.to_owned(), self.value(depth));
        }
        Value::Object(object)
    }

    /// The rows of a table: objects of one shape.
    fn rows(&mut self) -> Value {
        let length = self.below(12);
        let row = |index| json!({ "note": format!("row {index}"), "total": index, "cells": [index, 2, 3] });
        (0..length).map(row).collect()
    }

    fn data(&mut self) -> Value {
        let mut data = self.object(3);
        if self.chance(80) {
            data["rows"] = self.rows();
        }
        data
    }

    /// Changes one thing somewhere in the data.
    fn change_data(&mut self, value: &mut Value) {
        let inside = self.chance(65);
        match value {
            Value::Object(object) if !object.is_empty() => {
                let names: Vec<String> = object.keys().cloned().collect();
                let name = self.pick(&names).clone();
                if inside {
                    if let Some(member) = object.get_mut(&name) {
                        self.change_data(member);
                    }
                } else if self.chance(30) {
                    object.remove(&name);
                } else {
                    let name = if self.chance(50) {
                        name
                    } else {
                        (*self.pick(&NAMES)).to_owned()
                    };
                    object.insert(name, self.value(2));
                }
            }
            Value::Array(items) if !items.is_empty() => {
                let index = self.below(items.len());
                match self.below(if inside { 5 } else { 10 }) {
                    0..=4 => self.change_data(&mut items[index]),
                    5 => _ = items.remove(index),
                    6 => items.insert(index, self.value(2)),
                    7 => items.push(self.value(2)),
                    8 => items.push(json!({ "note": "new", "total": 1, "cells": [] })),
                    _ => items.swap(index, 0),
                }
            }
            other => *other = self.value(2),
        }
    }

    fn id(&mut self, above: usize) -> String {
        format!("n{}", above + 1 + self.below(COMPONENTS - 1 - above))
    }

    fn children(&mut self, number: usize) -> Value {
        if self.chance(25) {
            return json!({ "componentId": self.id(number), "path": *self.pick(&LISTS) });
        }
        let ids: BTreeSet<String> = (0..self.below(5)).map(|_| self.id(number)).collect();
        json!(ids)
    }

    fn text(&mut self) -> Value {
        if self.chance(50) {
            json!({ "@path": *self.pick(&PLACES) })
        } else {
            json!(["one", "two", "three"][self.below(3)])
        }
    }

    fn component(&mut self, number: usize) -> Value {
        let leaf = number > COMPONENTS / 2 || (number > 0 && self.chance(30));
        let kind = if number == 0 {
            0
        } else if leaf {
            6 + self.below(3)
        } else {
            self.below(6)
        };
        match kind {
            0 | 1 => json!({ "component": "Column", "children": self.children(number) }),
            2 => json!({ "component": "List", "children": self.children(number) }),
            3 => json!({ "component": "Card", "child": self.id(number) }),
            4 => json!({
                "component": "Button", "child": self.id(number),
                "action": { "event": { "name": "press", "context": { "it": self.text(), "n": self.below(3) } } },
            }),
            5 => json!({ "component": "Tabs", "tabs": [
                { "title": self.text(), "child": self.id(number) },
                { "title": "second", "child": self.id(number) },
            ] }),
            6 => json!({ "component": "TextField", "label": "Note", "value": self.text() }),
            _ => json!({ "component": "Text", "text": self.text() }),
        }
    }
}

/// What a server knows of a surface before it writes one.
#[derive(Clone)]
struct Screen {
    components: BTreeMap<String, Value>,
    data: Value,
    send_data_model: bool,
}

fn number(id: &str) -> usize {
    id.strip_prefix('n')
        .map_or(0, |number| number.parse().expect("a number"))
}

impl Screen {
    fn new(random: &mut Random) -> Self {
        Self {
            components: BTreeMap::new(),
            data: random.data(),
            send_data_model: false,
        }
    }

    fn change(&mut self, random: &mut Random) {
        for _ in 0..=random.below(4) {
            let ids: Vec<String> = self.components.keys().cloned().collect();
            match random.below(20) {
                0..=8 if self.data != json!({}) => random.change_data(&mut self.data),
                // Another component under the same id.
                9..=13 => {
                    let id = random.pick(&ids).clone();
                    let component = random.component(number(&id));
                    self.components.insert(id, component);
                }
                // A child moves from one parent to another.
                14..=17 => {
                    let (from, to) = (random.pick(&ids).clone(), random.pick(&ids).clone());
                    let child = self.components[&from]["children"].get(0).cloned();
                    let Some(child) =
                        child.filter(|child| number(child.as_str().unwrap_or("n0")) > number(&to))
                    else {
                        continue;
                    };
                    let takes = |it: &Value| {
                        it["children"]
                            .as_array()
                            .is_some_and(|all| !all.contains(&child))
                    };
                    if takes(&self.components[&to]) {
                        let list = |it: &mut Self, id: &str| -> Vec<Value> {
                            let component = it.components.get_mut(id).expect("a component");
                            component["children"]
                                .as_array_mut()
                                .map(std::mem::take)
                                .unwrap_or_default()
                        };
                        let kept: Vec<Value> = list(self, &from).into_iter().skip(1).collect();
                        let mut more = list(self, &to);
                        more.push(child);
                        self.components.get_mut(&from).expect("a component")["children"] =
                            json!(kept);
                        self.components.get_mut(&to).expect("a component")["children"] =
                            json!(more);
                    }
                }
                18 => self.data = random.data(),
                _ if random.chance(10) => self.send_data_model = !self.send_data_model,
                _ if random.chance(30) => self.components.clear(),
                _ => {}
            }
            self.settle(random);
        }
    }

    /// Makes the components that are named and not there, and drops those that nothing names.
    fn settle(&mut self, random: &mut Random) {
        let catalogs = [basic()];
        let scope = Scope::new(&catalogs, Some(catalogs[0].id()));
        let mut open = vec!["root".to_owned()];
        let mut kept = BTreeMap::new();
        while let Some(id) = open.pop() {
            if kept.contains_key(&id) {
                continue;
            }
            let there = self.components.remove(&id);
            let component = there.unwrap_or_else(|| random.component(number(&id)));
            open.extend(
                references(&component, &scope)
                    .into_iter()
                    .map(|child| child.component_id),
            );
            kept.insert(id, component);
        }
        self.components = kept;
    }

    /// The surface, unless it would draw more than a page allows.
    fn surface(&self) -> Option<Surface> {
        let mut surface = Surface::new(SURFACE, &[basic()]).expect("the id is right");
        if self.send_data_model {
            surface.send_data_model();
        }
        surface
            .data("/", self.data.clone())
            .expect("the data is right");
        for (id, component) in &self.components {
            let mut settings = component.clone();
            let kind = settings
                .as_object_mut()
                .and_then(|it| it.remove("component"));
            let kind = kind.expect("a component has a name");
            surface
                .component(id, kind.as_str().expect("a name"), settings)
                .ok()?;
        }
        surface.paint().ok()?;
        Some(surface)
    }
}

/// The id of every surface.
pub const SURFACE: &str = "screen";

/// The path of the catalog of every pair, from the root of the repository.
pub const CATALOG: &str = "spec/vendor/a2ui/upstream/catalogs/basic/v1/catalog.json";

pub fn basic() -> Arc<Catalog> {
    static BASIC: std::sync::OnceLock<Arc<Catalog>> = std::sync::OnceLock::new();
    let load = || {
        let path = std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("../..")
            .join(CATALOG);
        let text = std::fs::read_to_string(path).expect("the catalog is there");
        let document = serde_json::from_str(&text).expect("the catalog is JSON");
        Arc::new(Catalog::from_json(&document).expect("the catalog loads"))
    };
    Arc::clone(BASIC.get_or_init(load))
}

/// This many pairs. The same seed gives the same pairs.
pub fn pairs(seed: u64, count: usize) -> impl Iterator<Item = (Surface, Surface)> {
    let mut random = Random(seed);
    let endless = std::iter::repeat_with(move || {
        let mut screen = Screen::new(&mut random);
        screen.settle(&mut random);
        let old = screen.surface()?;
        screen.change(&mut random);
        Some((old, screen.surface()?))
    });
    endless.flatten().take(count)
}

/// Surfaces that one page gets one after the other.
pub fn sequence(seed: u64, length: usize) -> Vec<Surface> {
    let mut random = Random(seed);
    let mut screen = Screen::new(&mut random);
    screen.settle(&mut random);
    let changing = std::iter::repeat_with(|| {
        let before = screen.clone();
        screen.change(&mut random);
        screen.send_data_model = false;
        let surface = screen.surface();
        if surface.is_none() {
            screen = before;
        }
        surface
    });
    changing.flatten().take(length).collect()
}
