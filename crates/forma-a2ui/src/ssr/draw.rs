//! The tree of a surface, written by the walker: which component stands where, with what values, under which key.
//! It follows `packages/a2ui/src/renderer/{kernel,children,context,compiled}.ts` at the moment a page has while it
//! takes a server's drawing over.

use std::borrow::Cow;
use std::cell::{Cell, RefCell};
use std::collections::HashMap;
use std::rc::Rc;
use std::sync::Arc;

use forma_ir::{
    json_to_slot_value, ChildPosition, Children, Component, IrError, SlotData, SlotValue,
};
use serde_json::{Map, Value};

use super::accessibility::{attributes_of, settings_of, Named};
use super::address::Media;
use super::settings::{Declared, Source};
use super::text::{self, Drawn};
use super::views::{Compiled, Facts, Given, Says, View, Views, CONTROL};
use super::RenderError;
use crate::check::Scope;
use crate::dataset::CATALOG_ID;
use crate::eval::{
    derive, evaluate_checks, fit_with_children, is_longer, resolve_dynamic, units, Budget,
    Evaluation, Field, Resolved,
};
use crate::pointer;
use crate::types::ValidationResultSeverity as Severity;
use crate::validate::SurfaceState;

/// Which component an element is: `ID` of `packages/a2ui/src/renderer/element.ts`.
const ID: &str = "data-a2ui-id";
/// Components one surface draws, with every row of every template counted: `MAX_NODES`.
const MAX_NODES: usize = 10_000;
/// Units in a data path, in the place of a row, and in the start of a DOM id: `MAX_PATH`.
const MAX_PATH: usize = 1_024;
/// Places in the data that one drawing reads. A page listens to each, and leaves out what comes after this many:
/// `MAX_SUBSCRIPTIONS`.
const MAX_SUBSCRIPTIONS: usize = 100_000;
/// Units of a key of a row. A longer one tells nothing apart: `MAX_KEY` of `children.ts`.
const MAX_KEY: usize = 200;
/// Levels of components that a served surface may have, the root included.
///
/// Each level takes stack of the thread that answers the request. In an unoptimized build that is about 58 KiB for a
/// component whose view has a list and a part that comes and goes around its child, as Tabs has: the walker's own
/// 19 KiB for each of the three. Twelve of them take 700 KiB, and `tests/ssr/caps.rs` draws them on a thread of
/// 1 MiB, the main thread of a program on Windows. What the innermost one asks for comes on top: calls and a
/// template 100 deep with a pattern in them make it 1.4 MiB, and the same tests draw that on 2 MiB, which a worker
/// of tokio has. An optimized build takes 0.15 MiB for the same. The walker itself would go to 64 levels, which are
/// 21 such components. A surface that is deeper is left to the page, which draws 51 levels.
pub(super) const MAX_DEPTH: usize = 12;

/// The row of a template that a component stands in, or the root of the data.
#[derive(Debug)]
struct Row {
    /// Its place in the data, as a canonical pointer.
    path: String,
    index: Option<usize>,
    /// What the row is called for good, where its rows have keys: `/orders/=42` for the one that is at `/orders/0`.
    name: Option<String>,
}

/// A component, as a child position names it.
struct Reference<'r> {
    id: &'r str,
    row: &'r Row,
    /// Tells it from the other references to the same id in the same position.
    suffix: String,
}

/// A component that is being drawn, and those around it.
struct Placed<'p> {
    parent: Option<&'p Placed<'p>>,
    id: &'p str,
    row: &'p Row,
    /// What every DOM id in it starts with.
    way: &'p str,
    depth: usize,
    /// HTML takes no block in it: its view says so of its children, or one around it does.
    phrasing: bool,
}

/// The values that a view is given, and what names the components of each child position in a row of a list.
type Values = (Map<String, Value>, HashMap<String, Value>);

/// What one component is drawn with, made once for a drawing: the fields need the page's list of media origins.
struct Fields {
    fields: Vec<Field>,
}

/// One drawing of one surface.
pub(super) struct Drawing<'a> {
    pub(super) state: &'a SurfaceState,
    pub(super) surface_id: &'a str,
    pub(super) data: &'a Value,
    pub(super) catalogs: Scope<'a>,
    pub(super) views: &'a [Views],
    pub(super) budget: &'a Budget,
    pub(super) media: Arc<Media>,
    /// What the application calls the frame.
    pub(super) label: &'a str,
    fields: RefCell<HashMap<*const Compiled, Rc<Fields>>>,
    nodes: Cell<usize>,
    /// Why the drawing ended, where that is no fault of the walker.
    failed: RefCell<Option<RenderError>>,
    /// The innermost component that the walker refused.
    blamed: RefCell<Option<String>>,
}

/// One step of a DOM id, as `encodeURIComponent` writes it.
fn step(text: &str, into: &mut String) {
    const HEX: &[u8; 16] = b"0123456789ABCDEF";
    for byte in text.bytes() {
        if byte.is_ascii_alphanumeric() || b"-_.!~*'()".contains(&byte) {
            into.push(char::from(byte));
        } else {
            into.push('%');
            into.push(char::from(HEX[usize::from(byte >> 4)]));
            into.push(char::from(HEX[usize::from(byte & 15)]));
        }
    }
}

/// The canonical pointer for decoded names. The root is `/`.
fn pointer_of<'n>(names: impl Iterator<Item = Cow<'n, str>>) -> String {
    let mut path = String::new();
    for name in names {
        path.push('/');
        path.push_str(&name.replace('~', "~0").replace('/', "~1"));
    }
    if path.is_empty() {
        path.push('/');
    }
    path
}

/// The absolute, canonical path that `path` means inside a scope: `resolvePath` of `engine/pointer.ts`.
fn resolve_path(path: &str, scope: &str) -> Option<String> {
    let around = if path.starts_with('/') { "" } else { scope };
    let own = if path == "." { "" } else { path };
    let names: Result<Vec<_>, _> = pointer::names(around)
        .ok()?
        .chain(pointer::names(own).ok()?)
        .collect();
    Some(pointer_of(names.ok()?.into_iter()))
}

fn below(path: &str, part: &str) -> String {
    let path = if path == "/" { "" } else { path };
    format!("{path}/{part}")
}

/// The value at these names inside `root`: `readAt` of `engine/data-model.ts`.
fn read_at<'v>(root: &'v Value, names: impl Iterator<Item = Cow<'v, str>>) -> Option<&'v Value> {
    let mut found = root;
    for name in names {
        found = match found {
            Value::Object(members) => members.get(name.as_ref())?,
            Value::Array(items) => items.get(crate::data_model::index(&name)?)?,
            _ => return None,
        };
    }
    Some(found)
}

/// A key as a part of a path that no number and no field can be: `keyText` of `children.ts`.
fn key_text(value: Option<&Value>) -> Option<String> {
    let text = match value? {
        Value::String(text) => Cow::Borrowed(text.as_str()),
        number @ Value::Number(_) => Cow::Owned(Resolved::Json(number).to_text().into_owned()),
        _ => return None,
    };
    // Many rows may share one long text.
    if is_longer(&text, MAX_KEY) {
        return None;
    }
    let mut key = String::from("=");
    step(&text, &mut key);
    Some(key.replace('~', "%7E"))
}

/// Ends the walk. The reason is in [`Drawing::failed`], or it is the walker's own.
fn ended() -> IrError {
    IrError::OutputLimitExceeded { limit: 0 }
}

impl<'a> Drawing<'a> {
    #[allow(clippy::too_many_arguments)] // one for each thing that a drawing is of
    pub(super) fn new(
        state: &'a SurfaceState,
        surface_id: &'a str,
        data: &'a Value,
        catalogs: Scope<'a>,
        views: &'a [Views],
        budget: &'a Budget,
        media: Arc<Media>,
        label: &'a str,
    ) -> Self {
        Self {
            state,
            surface_id,
            data,
            catalogs,
            views,
            budget,
            media,
            label,
            fields: RefCell::default(),
            nodes: Cell::new(0),
            failed: RefCell::new(None),
            blamed: RefCell::new(None),
        }
    }

    /// Why the drawing ended before the walker said so.
    pub(super) fn failure(&self) -> Option<RenderError> {
        self.failed.borrow_mut().take()
    }

    /// The component whose view the walker refused, or nothing where it was none.
    pub(super) fn blamed(&self) -> String {
        self.blamed.borrow_mut().take().unwrap_or_default()
    }

    /// Notes the component that an error of the walker came up in: the innermost one sees it first.
    fn blame(&self, id: &str, error: IrError) -> IrError {
        self.blamed
            .borrow_mut()
            .get_or_insert_with(|| id.to_owned());
        error
    }

    /// Whether the drawing has asked for more than it may: of the evaluator's budget, or of the places in the data
    /// that a page listens to.
    pub(super) fn is_spent(&self) -> bool {
        self.budget.is_spent() || self.budget.listened() > MAX_SUBSCRIPTIONS
    }

    fn fail(&self, error: RenderError) -> IrError {
        self.failed.borrow_mut().get_or_insert(error);
        ended()
    }

    fn too_large(&self) -> IrError {
        self.fail(RenderError::TooLarge)
    }

    /// Draws the component with the id of the root into the outermost position.
    pub(super) fn root(&self, children: &mut Children<'_>) -> Result<(), IrError> {
        // What every DOM id of the surface starts with: `a2ui-<surfaceId>`.
        let mut way = String::new();
        step(&format!("a2ui-{}", self.surface_id), &mut way);
        way.push(':');
        if way.len() > MAX_PATH {
            return Err(self.too_large());
        }
        let row = Row {
            path: "/".to_owned(),
            index: None,
            name: None,
        };
        let root = Reference {
            id: "root",
            row: &row,
            suffix: String::new(),
        };
        self.place(children, &root, None, &way, "")
    }

    /// Draws one component as the next row of a child position. `property` is what names it in its parent.
    fn place(
        &self,
        children: &mut Children<'_>,
        reference: &Reference<'_>,
        parent: Option<&Placed<'_>>,
        around: &str,
        property: &str,
    ) -> Result<(), IrError> {
        let (id, row, suffix) = (reference.id, reference.row, reference.suffix.as_str());
        // A component that is not there, or that stands inside itself for the same data, is not drawn by a page either.
        let Some(component) = self.state.component(id) else {
            return Ok(());
        };
        let mut above = parent;
        while let Some(placed) = above {
            if placed.id == id && placed.row.path == row.path {
                return Ok(());
            }
            above = placed.parent;
        }
        let depth = parent.map_or(0, |parent| parent.depth + 1);
        self.nodes.set(self.nodes.get() + 1);
        if depth >= MAX_DEPTH || self.nodes.get() > MAX_NODES {
            return Err(self.too_large());
        }
        let no_view = || {
            self.fail(RenderError::View {
                component_id: id.to_owned(),
            })
        };
        let name = component
            .get("component")
            .and_then(Value::as_str)
            .ok_or_else(no_view)?;
        let catalog = self.catalogs.catalog_of(component).ok_or_else(no_view)?;
        let views = self
            .views
            .iter()
            .find(|views| views.catalog.id() == catalog.id());
        let views = views.ok_or_else(no_view)?;
        let view = views.views.get(name).ok_or_else(no_view)?;

        // The key says which component is drawn: its type, where that is from, its id, and in a template its row.
        let own = self
            .state
            .catalog_id()
            .is_none_or(|own| own == catalog.id());
        let from = if own {
            String::new()
        } else {
            format!("@{}", catalog.id())
        };
        let key = format!("{name}{from}:{id}{suffix}");
        // The way from the root, because one component may stand in several places, for the same row too.
        let mut way = String::from(around);
        step(property, &mut way);
        way.push(':');
        step(&format!("{id}{suffix}"), &mut way);
        way.push(':');
        if way.len() > MAX_PATH {
            return Err(self.too_large());
        }
        let is_phrasing = parent.is_some_and(|parent| parent.phrasing);
        let placed = Placed {
            parent,
            id,
            row,
            way: &way,
            depth,
            phrasing: is_phrasing || matches!(view, View::Compiled(compiled) if compiled.phrasing),
        };
        let evaluation = Evaluation {
            data: self.data,
            catalogs: self.catalogs,
            path: &row.path,
            index: row.index,
            budget: self.budget,
        };
        let settings = match component.get("@accessibility") {
            Some(sent) => {
                let sent = resolve_dynamic(sent, &evaluation);
                Some(settings_of(&sent, self.label, self.budget).ok_or_else(|| self.too_large())?)
            }
            None => None,
        };

        let View::Compiled(compiled) = view else {
            // The box that a page describes for it while it takes over, as a row of no run.
            let key = format!("~{key}");
            let mut attributes = vec![(ID, id.to_owned())];
            if let Some(settings) = &settings {
                let named = Named {
                    tag: "div",
                    has_role: false,
                    empty_alt: false,
                };
                let (element, control) = attributes_of(settings, named);
                attributes.extend(control.into_iter().chain(element));
            }
            let attributes = pairs(&attributes);
            let mut empty = Component::new(&views.empty_box, SlotData::new(0), &key);
            empty.attributes = &attributes;
            let walked = children.component(empty, &mut |_, _| Ok(()));
            return walked.map_err(|error| self.blame(id, error));
        };

        let (mut props, found) = self.props(compiled, component, &evaluation, &way, &views.says)?;
        // A text that is read as Markdown is one text in its place, or elements there.
        let mut read = Vec::new();
        for (name, slots) in &compiled.markdown {
            let text = props.get(name).and_then(Value::as_str).unwrap_or_default();
            match text::drawn(text, is_phrasing, self.budget).ok_or_else(|| self.too_large())? {
                Drawn::Text(words) => {
                    if props.contains_key(name) {
                        props.insert(name.clone(), Value::from(words));
                    }
                }
                Drawn::Elements(steps) => read.push((slots, steps)),
            }
        }
        let mut starts: Vec<Vec<[(&str, &str); 1]>> = read.iter().map(|_| Vec::new()).collect();
        let read: Vec<(u16, Vec<forma_ir::MarkupPiece<'_>>)> = read
            .iter()
            .zip(&mut starts)
            .flat_map(|((slots, steps), starts)| {
                let all = text::pieces(steps, starts);
                slots.iter().map(move |slot| (*slot, all.clone()))
            })
            .collect();
        let written: Vec<(u16, &[forma_ir::MarkupPiece<'_>])> = read
            .iter()
            .map(|(slot, all)| (*slot, all.as_slice()))
            .collect();
        // In these two catalogs every component has a weight, and no view draws it.
        let weight = match component.get("weight") {
            Some(weight) if [super::BASIC, CATALOG_ID].contains(&catalog.id()) => {
                flex_grow(&resolve_dynamic(weight, &evaluation))
            }
            _ => None,
        };
        if self.is_spent() {
            return Err(self.too_large());
        }
        let mut slots = SlotData::new_from_defaults(&compiled.module.slots);
        for (name, slot) in &compiled.slots {
            if let Some(value) = props.get(name) {
                slots.set(*slot, json_to_slot_value(value));
            }
        }

        let mut on_root = vec![(ID, id.to_owned())];
        on_root.extend(weight.map(|style| ("style", style)));
        let mut on_control = Vec::new();
        if let Some(settings) = &settings {
            let named = compiled.control.as_ref().unwrap_or(&compiled.root);
            let (element, control) = attributes_of(settings, facts_now(named, &props));
            // Only where the view writes no attribute of that name itself.
            let free =
                |facts: &Facts, all: Vec<(&'static str, String)>| -> Vec<(&'static str, String)> {
                    let all = all.into_iter();
                    all.filter(|(name, _)| !facts.own.contains(*name)).collect()
                };
            match &compiled.control {
                Some(facts) => on_control = free(facts, control),
                None => on_root.extend(free(&compiled.root, control)),
            }
            on_root.extend(free(&compiled.root, element));
        }
        let (on_root, on_control) = (pairs(&on_root), pairs(&on_control));
        let mut drawn = Component::new(&compiled.module, slots, &key);
        drawn.attributes = &on_root;
        drawn.child_slots = &compiled.child_slots;
        // An empty text is empty for the stylesheet too, as in the page. `./adopt` puts the node there that core takes.
        drawn.holds_empty_texts = false;
        drawn.written = &written;
        if !on_control.is_empty() {
            drawn.marked = Some((CONTROL, &on_control));
        }
        let walked = children.component(drawn, &mut |position, inner| {
            self.fill(compiled, component, &found, &placed, position, inner)
        });
        walked.map_err(|error| self.blame(id, error))
    }

    /// The values that a view is given: each setting in its declared type, the states, the derived values, the DOM id
    /// and what the check rules say. Beside them, what names the components of each child position in a row.
    fn props(
        &self,
        compiled: &Compiled,
        component: &Value,
        evaluation: &Evaluation<'_>,
        way: &str,
        says: &Says,
    ) -> Result<Values, IrError> {
        let fields = self.fields_of(compiled);
        let mut props = Map::new();
        let mut found = HashMap::new();
        for (setting, field) in compiled.shape.settings.iter().zip(&fields.fields) {
            let name = &setting.named.name;
            let sent = |name: &str| {
                component
                    .get(name)
                    .map_or(Resolved::Nothing, |sent| resolve_dynamic(sent, evaluation))
            };
            let value = match &setting.source {
                Source::Action => {
                    props.insert(name.clone(), Value::from(component.get(name).is_some()));
                    continue;
                }
                // A child position at the top holds no value: the walker asks for its components.
                Source::Own(_) if matches!(setting.named.kind, Declared::Child { .. }) => continue,
                Source::Own(holds) => {
                    let value = sent(name);
                    // The object form of a setting is handed over field by field, and the setting itself is then absent.
                    if *holds && value.is_object() {
                        Resolved::Nothing
                    } else {
                        value
                    }
                }
                Source::Inside(holder) => sent(holder).member(name),
            };
            let (fitted, children) = fit_with_children(&value, field, self.budget);
            props.extend(fitted.map(|fitted| (name.clone(), fitted)));
            found.extend(children);
        }
        derive(&compiled.notes, &mut props);
        props.insert("domId".to_owned(), Value::from(way));
        if compiled.shape.checks {
            let rules = component.get("@checks").unwrap_or(&Value::Null);
            let results = evaluate_checks(rules, evaluation).validation_results;
            let first = |invalid: bool| {
                let mut all = results.iter();
                let found =
                    all.find(|result| matches!(result.severity, Severity::Error) == invalid);
                found.map(|result| {
                    let message = result.message.as_deref().unwrap_or_default();
                    says.instead(message, result.failure.is_some()).to_owned()
                })
            };
            let (error, hint) = (first(true), first(false));
            props.insert("invalid".to_owned(), Value::from(error.is_some()));
            let error = error.unwrap_or_default();
            for (name, setting) in &compiled.missing {
                let asks =
                    is_empty(props.get(setting)) && asks_for(component.get(setting), rules, &error);
                let says = if asks { error.as_str() } else { "" };
                props.insert(name.clone(), Value::from(says));
            }
            props.insert("error".to_owned(), Value::from(error));
            props.insert("hint".to_owned(), Value::from(hint.unwrap_or_default()));
        }
        if self.is_spent() {
            return Err(self.too_large());
        }
        Ok((props, found))
    }

    fn fields_of(&self, compiled: &Compiled) -> Rc<Fields> {
        let known = self
            .fields
            .borrow()
            .get(&std::ptr::from_ref(compiled))
            .cloned();
        known.unwrap_or_else(|| {
            let settings = compiled.shape.settings.iter();
            let fields = Rc::new(Fields {
                fields: settings
                    .map(|setting| setting.named.field(&self.media))
                    .collect(),
            });
            self.fields
                .borrow_mut()
                .insert(std::ptr::from_ref(compiled), Rc::clone(&fields));
            fields
        })
    }

    /// The walker has reached a child position of `placed`: draws the components that stand there.
    fn fill(
        &self,
        compiled: &Compiled,
        component: &Value,
        found: &HashMap<String, Value>,
        placed: &Placed<'_>,
        position: ChildPosition<'_>,
        children: &mut Children<'_>,
    ) -> Result<(), IrError> {
        let Some(known) = compiled.positions.get(&position.slot_id) else {
            return Ok(());
        };
        // At the top the setting names them, as it was sent. In a row of a list, the row's field holds the way to it.
        let (property, names) = match (&known.setting, position.value) {
            (Some(setting), _) => (setting.as_str(), component.get(setting)),
            (None, SlotValue::Text(way)) => (way.as_str(), found.get(way)),
            (None, _) => return Ok(()),
        };
        let Some(names) = names else {
            return Ok(());
        };
        let own = |id| Reference {
            id,
            row: placed.row,
            suffix: String::new(),
        };
        let mut draw = |reference: &Reference<'_>| {
            self.place(children, reference, Some(placed), placed.way, property)
        };
        match names {
            Value::String(id) if !known.several => draw(&own(id)),
            Value::Array(ids) if known.several => {
                // The same id twice in one position is two instances, told apart by how often it came before.
                let mut seen: HashMap<&str, usize> = HashMap::new();
                for id in ids.iter().filter_map(Value::as_str) {
                    let earlier = seen.entry(id).or_default();
                    let mut reference = own(id);
                    if *earlier > 0 {
                        reference.suffix = format!("#{earlier}");
                    }
                    *earlier += 1;
                    draw(&reference)?;
                }
                Ok(())
            }
            Value::Object(template) if known.several => {
                let (Some(id), Some(path)) = (
                    template.get("componentId").and_then(Value::as_str),
                    template.get("path").and_then(Value::as_str),
                ) else {
                    return Ok(());
                };
                for (row, suffix) in self.rows(component, path, placed.row)? {
                    draw(&Reference {
                        id,
                        row: &row,
                        suffix,
                    })?;
                }
                Ok(())
            }
            _ => Ok(()),
        }
    }

    /// One row for each entry of the list at `path`, with what tells it apart in its key: `childrenOf` of
    /// `children.ts`. A component with the key hint names its rows by what the hint points at.
    fn rows(
        &self,
        component: &Value,
        path: &str,
        scope: &Row,
    ) -> Result<Vec<(Row, String)>, IrError> {
        let wrong = || {
            self.fail(RenderError::View {
                component_id: component
                    .get("id")
                    .and_then(Value::as_str)
                    .unwrap_or_default()
                    .to_owned(),
            })
        };
        if units(path) > MAX_PATH {
            return Err(self.too_large());
        }
        // More parts than data has levels: nothing can be there.
        if path.split('/').filter(|part| !part.is_empty()).count() > crate::check::MAX_DEPTH {
            return Ok(Vec::new());
        }
        let list = resolve_path(path, &scope.path).ok_or_else(wrong)?;
        if units(&list) > MAX_PATH {
            return Err(self.too_large());
        }
        // A page listens to the list, and a server looks at it.
        let parts = list.split('/').filter(|part| !part.is_empty()).count();
        self.budget.listen(parts, units(&list));
        let counted = self.budget.look_over(1).is_some() && !self.is_spent();
        let names = pointer::names(&list).map_err(|_| wrong())?;
        let names: Result<Vec<_>, _> = names.collect();
        let all = read_at(self.data, names.map_err(|_| wrong())?.into_iter());
        let all = all
            .and_then(Value::as_array)
            .map(Vec::as_slice)
            .unwrap_or_default();
        let count = all.len();
        if !counted || count > MAX_NODES {
            return Err(self.too_large());
        }
        if count == 0 {
            return Ok(Vec::new());
        }
        // No row is at a place that is too long: `Surface::paint` refuses data with a longer path than `MAX_PATH`.
        let at = |index: usize| below(&list, &index.to_string());
        let plain = |index: usize| {
            let path = at(index);
            let suffix = format!(":{path}");
            (
                Row {
                    path,
                    index: Some(index),
                    name: None,
                },
                suffix,
            )
        };
        let field = key_field(component);
        if field.is_none() && scope.name.is_none() {
            return Ok((0..count).map(plain).collect());
        }
        // A name goes on from the name of the row around it.
        let base =
            resolve_path(path, scope.name.as_deref().unwrap_or(&scope.path)).ok_or_else(wrong)?;
        if units(&base) > MAX_PATH {
            return Ok((0..count).map(plain).collect());
        }
        // Each row is looked at.
        if self.budget.look_over(count).is_none() {
            return Err(self.too_large());
        }
        let keys: Vec<Option<String>> = all
            .iter()
            .map(|row| {
                let field = field.as_ref()?;
                key_text(read_at(
                    row,
                    field.iter().map(|name| Cow::Borrowed(name.as_str())),
                ))
            })
            .collect();
        // A row whose key is missing, or is the key of another row too, is called by its number.
        let mut times: HashMap<Option<&str>, usize> = HashMap::new();
        for key in &keys {
            *times.entry(key.as_deref()).or_default() += 1;
        }
        let rows = keys.iter().enumerate().map(|(index, key)| {
            let own = key
                .as_deref()
                .filter(|key| times[&Some(*key)] == 1 && units(&base) + key.len() < MAX_PATH);
            let name = below(&base, own.unwrap_or(&index.to_string()));
            let suffix = format!(":{name}");
            (
                Row {
                    path: at(index),
                    index: Some(index),
                    name: Some(name),
                },
                suffix,
            )
        });
        Ok(rows.collect())
    }
}

/// Whether a setting holds nothing: no text, no entry, not ticked, or no value at all. 0 is a number. `holds` of
/// `packages/a2ui/src/renderer/compiled.ts`.
fn is_empty(value: Option<&Value>) -> bool {
    match value {
        None | Some(Value::Null | Value::Bool(false)) => true,
        Some(Value::String(text)) => text.is_empty(),
        Some(Value::Array(entries)) => entries.is_empty(),
        Some(_) => false,
    }
}

/// Whether `sentence` is that of a rule which asks for the setting `own`: the function `required`, or the binding of the
/// setting itself, which is how a rule says that a box must be ticked. `asks` of
/// `packages/a2ui/src/renderer/context.ts`.
fn asks_for(own: Option<&Value>, rules: &Value, sentence: &str) -> bool {
    let mut rules = rules.as_array().into_iter().flatten();
    rules.any(|rule| {
        let condition = rule
            .get("condition")
            .filter(|condition| condition.is_object());
        let call = condition.and_then(|condition| condition.get("@call")?.as_str());
        rule.get("message").and_then(Value::as_str) == Some(sentence)
            && condition.is_some()
            && (call == Some("required") || condition == own)
    })
}

fn pairs<'p>(attributes: &'p [(&'static str, String)]) -> Vec<(&'p str, &'p str)> {
    let all = attributes.iter();
    all.map(|(name, value)| (*name, value.as_str())).collect()
}

/// Where a row holds what tells it from the others, if the agent said so: `dev_getforma_key` with a `path` that
/// starts at the row. A path that cannot be read says nothing, and neither does one that is longer than a data path may
/// be: every instance of the component would take it apart again.
fn key_field(component: &Value) -> Option<Vec<String>> {
    let hint = component
        .get("@metadata")?
        .get("extensions")?
        .get("dev_getforma_key")?;
    // JavaScript has one kind of number: 1.0 is 1.
    if hint.get("version")?.as_f64() != Some(1.0) {
        return None;
    }
    let path = hint.get("path")?.as_str()?;
    if path.starts_with('/') || is_longer(path, MAX_PATH) {
        return None;
    }
    let own = if path == "." { "" } else { path };
    let names: Result<Vec<_>, _> = pointer::names(own).ok()?.collect();
    Some(names.ok()?.into_iter().map(Cow::into_owned).collect())
}

/// What the view says on the element that is named, now that its values are known.
fn facts_now<'f>(facts: &'f Facts, props: &Map<String, Value>) -> Named<'f> {
    let written = |given: &Given| match given {
        Given::Nothing => None,
        Given::Fixed(value) => Some(Some(value.clone())),
        // An attribute is not written for nothing and for false.
        Given::Bound(name) => match props.get(name) {
            None | Some(Value::Null | Value::Bool(false)) => None,
            Some(value) => Some(Some(Resolved::Json(value).to_text().into_owned())),
        },
        Given::Unknown => Some(None),
    };
    Named {
        tag: &facts.tag,
        has_role: written(&facts.role).is_some(),
        empty_alt: written(&facts.alt) == Some(Some(String::new())),
    }
}

/// The style of a weight, in the text that a browser gives it: only for a number of at most six decimals that is not
/// negative and has no exponent. Any other is left to the page.
fn flex_grow(weight: &Resolved<'_>) -> Option<String> {
    let number = match weight {
        Resolved::Json(Value::Number(number)) | Resolved::Made(Value::Number(number)) => {
            number.as_f64()?
        }
        _ => return None,
    };
    if !number.is_finite() || number < 0.0 {
        return None;
    }
    let text = weight.to_text();
    let decimals = text
        .split_once('.')
        .map_or(0, |(_, decimals)| decimals.len());
    (text
        .bytes()
        .all(|byte| byte.is_ascii_digit() || byte == b'.')
        && decimals <= 6)
        .then(|| format!("flex-grow: {text};"))
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;

    #[test]
    fn a_step_of_a_dom_id_is_written_as_a_page_writes_it() {
        let mut way = String::new();
        step("a b/c:\u{e9}~'()*!-_.\u{1f600}", &mut way);
        assert_eq!(way, "a%20b%2Fc%3A%C3%A9~'()*!-_.%F0%9F%98%80");
    }

    #[test]
    fn a_path_in_a_scope_is_the_canonical_one() {
        assert_eq!(resolve_path("/a//b/", "/x").as_deref(), Some("/a/b"));
        assert_eq!(resolve_path("b/c", "/a").as_deref(), Some("/a/b/c"));
        assert_eq!(resolve_path(".", "/a/0").as_deref(), Some("/a/0"));
        assert_eq!(resolve_path("", "/").as_deref(), Some("/"));
        assert_eq!(resolve_path("a~1b/~0", "/").as_deref(), Some("/a~1b/~0"));
        assert_eq!(resolve_path("a~2", "/"), None);
        assert_eq!(resolve_path("__proto__", "/"), None);
        assert_eq!(below("/", "0"), "/0");
        assert_eq!(below("/rows", "=a"), "/rows/=a");
    }

    #[test]
    fn a_key_of_a_row_is_a_text_or_a_number_and_no_longer_than_a_page_takes() {
        assert_eq!(key_text(Some(&json!("a b~"))).as_deref(), Some("=a%20b%7E"));
        assert_eq!(key_text(Some(&json!(""))).as_deref(), Some("="));
        assert_eq!(key_text(Some(&json!(42))).as_deref(), Some("=42"));
        assert_eq!(key_text(Some(&json!(1.5))).as_deref(), Some("=1.5"));
        assert_eq!(key_text(Some(&json!(true))), None);
        assert_eq!(key_text(Some(&json!(null))), None);
        assert_eq!(key_text(None), None);
        assert!(key_text(Some(&json!("a".repeat(200)))).is_some());
        assert_eq!(key_text(Some(&json!("a".repeat(201)))), None);
    }

    #[test]
    fn a_weight_is_written_only_as_a_browser_writes_it() {
        let style = |weight: Value| flex_grow(&Resolved::Json(&weight));
        assert_eq!(style(json!(2)).as_deref(), Some("flex-grow: 2;"));
        assert_eq!(style(json!(0)).as_deref(), Some("flex-grow: 0;"));
        assert_eq!(style(json!(0.5)).as_deref(), Some("flex-grow: 0.5;"));
        assert_eq!(
            style(json!(1.125_001)).as_deref(),
            Some("flex-grow: 1.125001;")
        );
        for left_to_the_page in [
            json!(-1),
            json!(1.000_000_1),
            json!(1e21),
            json!(1e-7),
            json!("2"),
            json!(null),
            json!(true),
        ] {
            assert_eq!(style(left_to_the_page.clone()), None, "{left_to_the_page}");
        }
    }
}
