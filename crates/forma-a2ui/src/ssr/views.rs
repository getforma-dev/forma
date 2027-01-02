//! The compiled views of one catalog, checked before the server listens: each against the document of its catalog and
//! the notes for the server, so that no request finds out that a view cannot be drawn.

use std::collections::{BTreeMap, HashMap, HashSet};
use std::fmt;
use std::sync::Arc;

use forma_ir::schema::{PropField, PropType};
use forma_ir::{elements, text_slots, IrModule, MarkupElement, SlotSource};
use serde_json::Value;

use super::settings::{shape, Declared, Named, Setting, Shape, Source};
use crate::catalog::Catalog;
use crate::eval::{NO_ADDRESS, UNCHECKED};

/// What a view marks the element with that a person uses, where that is not its root: `CONTROL` of
/// `packages/a2ui/src/renderer/accessibility.ts`.
pub(super) const CONTROL: &str = "data-control";

/// What every view is given beside its settings, and a view with check rules too: `EVERY` and `CHECKED` of
/// `packages/a2ui/src/build/read.ts`.
const EVERY: &str = "domId";
const CHECKED: [&str; 3] = ["invalid", "error", "hint"];

/// Why the views of a catalog cannot be drawn with: a component, and one sentence about its view.
#[derive(Debug, Clone, PartialEq, Eq)]
#[non_exhaustive]
pub struct ViewError {
    /// The name of the component in its catalog.
    pub component: String,
    /// What is wrong. It names settings and elements of the view, which are the application's own.
    pub message: String,
}

impl fmt::Display for ViewError {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(formatter, "{}: {}", self.component, self.message)
    }
}

impl std::error::Error for ViewError {}

/// The words of an application for the sentences that a server writes by itself. `None` is the English of the package.
#[derive(Debug, Clone, Default)]
pub(super) struct Says {
    /// What the function `email` says of a text that is no address, when the agent gives no sentence of its own.
    pub(super) email: Option<String>,
    /// What stands at a field whose rule could not be worked out, when the agent gives no sentence of its own.
    pub(super) unchecked: Option<String>,
}

impl Says {
    /// A sentence of a rule as the page says it: the application's words in place of the package's own.
    pub(super) fn instead<'a>(&'a self, message: &'a str, has_failed: bool) -> &'a str {
        let own = match message {
            NO_ADDRESS => &self.email,
            UNCHECKED if has_failed => &self.unchecked,
            _ => &None,
        };
        own.as_deref().unwrap_or(message)
    }
}

/// The compiled views of one catalog, made before the server listens.
///
/// [`new`](Self::new) checks every view against the document of its catalog. So a view that a server cannot draw as a
/// page draws it stops the start of the server, and no request.
#[derive(Debug)]
pub struct Views {
    pub(super) catalog: Arc<Catalog>,
    pub(super) views: HashMap<String, View>,
    /// What stands in the place of a component that has no view.
    pub(super) empty_box: IrModule,
    pub(super) says: Says,
}

/// An empty, hidden `div`, compiled from `tests/fixtures/box/box.tsx`.
const EMPTY_BOX: &[u8] = include_bytes!("box.ir");

/// How one component is drawn.
#[derive(Debug)]
pub(super) enum View {
    /// It has no view for a server: an empty, hidden box stands in its place until the page runs.
    BrowserOnly,
    Compiled(Box<Compiled>),
}

/// A view and what it is drawn with.
#[derive(Debug)]
pub(super) struct Compiled {
    pub(super) module: IrModule,
    pub(super) shape: Shape,
    /// The component's entry in `server.json`: `keys`, `state` and `derive`.
    pub(super) notes: Value,
    /// The values that the module declares, each with its slot.
    pub(super) slots: Vec<(String, u16)>,
    /// The slots that are child positions.
    pub(super) child_slots: Vec<u16>,
    /// For a child position at the top of the component: its setting, and whether it may name several.
    pub(super) positions: HashMap<u16, Position>,
    pub(super) root: Facts,
    /// The element that the view marks as its control, if it marks one.
    pub(super) control: Option<Facts>,
    /// The text settings that are read as Markdown, each with the slots that the view shows it in: `markdown` of the
    /// notes. Empty for a page that shows the texts as they are written.
    pub(super) markdown: Vec<(String, Vec<u16>)>,
    /// The values that are first what the checks say while a setting holds nothing, each with that setting: `missing` of
    /// the notes.
    pub(super) missing: Vec<(String, String)>,
    /// Its children stand where HTML takes no block: `phrasing` of the notes.
    pub(super) phrasing: bool,
}

/// A child position of a view.
#[derive(Debug, Clone)]
pub(super) struct Position {
    /// The setting that names its components. `None` in a row of a list, where the row's field says which it is.
    pub(super) setting: Option<String>,
    pub(super) several: bool,
}

/// Where the view gets an attribute of an element from.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(super) enum Given {
    Nothing,
    /// As it is written in the view.
    Fixed(String),
    /// The value that the view is given under this name.
    Bound(String),
    /// A value that is not known before the view is walked. A server then adds nothing that depends on it.
    Unknown,
}

/// What a view says itself on an element that a server adds attributes to.
#[derive(Debug, Clone)]
pub(super) struct Facts {
    pub(super) tag: String,
    pub(super) role: Given,
    pub(super) alt: Given,
    /// The names of the attributes that the view writes there itself. A server adds none of these: one that stands
    /// in the view comes first in the HTML, where a browser keeps it, and one that the view binds is compared by the
    /// page that takes over.
    pub(super) own: HashSet<String>,
}

impl Views {
    /// Checks the views of `catalog`. `server` is the catalog's `server.json`: for each component its `keys`, `state`
    /// and `derive`, or `browserOnly`. `modules` are the compiled views, each with the name of its component.
    ///
    /// # Errors
    ///
    /// Each view that a server cannot draw as a page draws it:
    ///
    /// - A component has no module and is not `browserOnly` in the notes, or it has both. A module has no component.
    /// - A module cannot be read, or holds an island: a component of a surface is drawn by the page's renderer, and
    ///   an island would be drawn by another.
    /// - The values that a module declares are not the settings of the document, with the states and derived values
    ///   of the notes. Then the view was built from another document.
    /// - A setting can hold any value or one of several shapes.
    /// - A child position stands where a browser moves an element away: in a `p`, a `table`, an `svg`, a `math`, a
    ///   `textarea`, a `title` or a `select`. Or the view places one child position twice, or binds it to an attribute.
    pub fn new(
        catalog: Arc<Catalog>,
        server: &Value,
        modules: Vec<(String, Vec<u8>)>,
    ) -> Result<Self, Vec<ViewError>> {
        let mut errors = Vec::new();
        let mut refuse = |component: &str, message: String| {
            errors.push(ViewError {
                component: component.to_owned(),
                message,
            });
        };
        let mut given: BTreeMap<String, Vec<u8>> = BTreeMap::new();
        for (name, bytes) in modules {
            if !catalog.components().contains_key(&name) {
                refuse(
                    &name,
                    "has a view and is no component of the catalog".to_owned(),
                );
            } else if given.insert(name.clone(), bytes).is_some() {
                refuse(&name, "has two views".to_owned());
            }
        }
        let mut views = HashMap::new();
        for (name, entry) in catalog.components() {
            let notes = server.get(name).unwrap_or(&Value::Null);
            let browser_only = notes.get("browserOnly") == Some(&Value::Bool(true));
            let view = match (given.get(name), browser_only) {
                (None, true) => View::BrowserOnly,
                (None, false) => {
                    let says = "has no view, and the notes for the server do not say that it is browserOnly";
                    refuse(name, says.to_owned());
                    continue;
                }
                (Some(_), true) => {
                    refuse(
                        name,
                        "has a view, and the notes for the server say that it is browserOnly"
                            .to_owned(),
                    );
                    continue;
                }
                (Some(bytes), false) => {
                    let schema = &catalog.document["components"][name];
                    match compiled(&catalog.document, schema, &entry.own_keys, notes, bytes) {
                        Ok(compiled) => View::Compiled(Box::new(compiled)),
                        Err(message) => {
                            refuse(name, message);
                            continue;
                        }
                    }
                }
            };
            views.insert(name.clone(), view);
        }
        let empty_box = IrModule::parse(EMPTY_BOX);
        if let Err(error) = &empty_box {
            refuse("", format!("the crate's own box cannot be read. {error}"));
        }
        match empty_box {
            Ok(empty_box) if errors.is_empty() => Ok(Self {
                catalog,
                views,
                empty_box,
                says: Says::default(),
            }),
            _ => Err(errors),
        }
    }

    /// The id of the catalog that these views draw.
    #[must_use]
    pub fn catalog_id(&self) -> &str {
        self.catalog.id()
    }

    /// For a page that shows the texts of `component` as they are written, with their `#` and `*`: one that gives the
    /// Text of the Basic Catalog the `plainText` of `@getforma/a2ui/basic`. The server then writes them so too.
    ///
    /// Without it such a page does not keep the HTML of a text with a heading, a list or emphasis in it: it draws the
    /// surface itself. A name that the catalog does not have changes nothing.
    #[must_use]
    pub fn plain(mut self, component: &str) -> Self {
        if let Some(View::Compiled(compiled)) = self.views.get_mut(component) {
            compiled.markdown.clear();
        }
        self
    }

    /// For a page in another language: the words of the application in place of the English sentences that a server
    /// writes by itself. `messages` is the text of the JSON that the page gives to `conversation` as `messages`, whose
    /// names `messages.json` of `@getforma/a2ui` lists. A server writes two of them, into the first HTML of a
    /// component whose rule did not pass: `email` and `unchecked`. Every other name is the page's alone.
    ///
    /// A page that has other words for the two than its server does not keep the HTML of such a component: it draws
    /// the surface itself.
    ///
    /// # Errors
    ///
    /// The text is no JSON object, or one of the two names has a value that is no text. The sentence says which.
    pub fn messages(mut self, messages: &str) -> Result<Self, String> {
        let words: Value = serde_json::from_str(messages)
            .map_err(|error| format!("the messages are no JSON: {error}"))?;
        let words = words.as_object().ok_or("the messages are no JSON object")?;
        let word = |name: &str| match words.get(name) {
            None => Ok(None),
            Some(Value::String(text)) => Ok(Some(text.clone())),
            Some(_) => Err(format!(
                "the messages have a value for {name:?} that is no text"
            )),
        };
        self.says = Says {
            email: word("email")?,
            unchecked: word("unchecked")?,
        };
        Ok(self)
    }
}

fn compiled(
    document: &Value,
    schema: &Value,
    own_keys: &[&str],
    notes: &Value,
    bytes: &[u8],
) -> Result<Compiled, String> {
    let module =
        IrModule::parse(bytes).map_err(|error| format!("its view cannot be read. {error}"))?;
    if !module.islands.is_empty() {
        return Err(
            "its view holds an island, which the renderer of a surface does not draw".to_owned(),
        );
    }
    let shape = shape(document, schema, own_keys, notes)?;
    let missing = missing(&shape, notes)?;
    let slots = declared(&module, &shape, notes)?;

    let unreadable = |error| format!("its view cannot be read. {error}");
    let mut positions = HashMap::new();
    let mut child_slots = Vec::new();
    let mut placed = HashSet::new();
    for place in text_slots(&module).map_err(unreadable)? {
        let Some(several) = child_at(&shape.settings, &place.source) else {
            continue;
        };
        let name = place.source.join(".");
        if !placed.insert(place.source.clone()) || child_slots.contains(&place.slot_id) {
            return Err(format!(
                "its view places {name:?} twice, and a component stands in one place"
            ));
        }
        if let Some(around) = moved_in(&place.ancestors) {
            return Err(format!(
                "its view places {name:?} inside a {around}, where a browser does not leave an element"
            ));
        }
        child_slots.push(place.slot_id);
        let setting = match place.source.as_slice() {
            [only] => Some((*only).to_owned()),
            _ => None,
        };
        positions.insert(place.slot_id, Position { setting, several });
    }
    let all = elements(&module).map_err(unreadable)?;
    for element in &all {
        if let Some((name, _)) = element
            .bound
            .iter()
            .find(|(_, slot)| child_slots.contains(slot))
        {
            return Err(format!(
                "its view binds the attribute {name:?} to a child position, which holds no value"
            ));
        }
    }
    let Some(first) = all.first() else {
        return Err("its view has no element".to_owned());
    };
    let named = |slot: u16| {
        slots
            .iter()
            .find(|(_, id)| *id == slot)
            .map(|(name, _)| name.clone())
    };
    let root = facts(first, &named);
    let mut marked = all.iter().filter(|element| is_marked(element));
    let control = marked.next().map(|element| facts(element, &named));
    if let Some(control) = &control {
        // Only one of them is there at a time, and what a server adds to it must be right for each.
        let same = |other: &MarkupElement<'_>| {
            let other = facts(other, &named);
            kind_of(&other.tag) == kind_of(&control.tag)
                && other.role == control.role
                && other.alt == control.alt
        };
        if !marked.all(same) {
            return Err(format!(
                "its view marks elements of several kinds with {CONTROL}, and a server names one before it knows which is drawn"
            ));
        }
    }
    let markdown = markdown(&module, &shape, notes, &all)?;
    Ok(Compiled {
        module,
        shape,
        notes: notes.clone(),
        slots,
        child_slots,
        positions,
        root,
        control,
        markdown,
        missing,
        phrasing: notes.get("phrasing") == Some(&Value::Bool(true)),
    })
}

/// The settings that the notes call Markdown, each with the slots of the places where the view shows it as a text.
///
/// A server writes headings, lists and paragraphs there. So each has to be a plain text, has to stand where a browser
/// leaves such elements as they are written, and may be bound to no attribute: an attribute holds the text as it was
/// sent, and the slot may hold the words of one paragraph.
fn markdown(
    module: &IrModule,
    shape: &Shape,
    notes: &Value,
    all: &[MarkupElement<'_>],
) -> Result<Vec<(String, Vec<u16>)>, String> {
    let Some(names) = notes.get("markdown") else {
        return Ok(Vec::new());
    };
    let names = names
        .as_array()
        .ok_or("the notes for the server name its Markdown as something else than a list")?;
    let places = text_slots(module).map_err(|error| format!("its view cannot be read. {error}"))?;
    let mut found = Vec::new();
    for name in names {
        let name = name
            .as_str()
            .ok_or("the notes for the server name its Markdown as something else than texts")?;
        let is_plain_text = shape.settings.iter().any(|setting| {
            let any_text = matches!(
                setting.named.kind,
                Declared::Text {
                    pattern: None,
                    uri: false,
                    media: false
                }
            );
            setting.named.name == name && setting.source == Source::Own(false) && any_text
        });
        if !is_plain_text {
            return Err(format!(
                "the notes say that {name:?} is Markdown, and it is no text setting that takes any text"
            ));
        }
        let mut slots = Vec::new();
        for place in places.iter().filter(|place| place.source == [name]) {
            if let Some(around) = moved_in(&place.ancestors) {
                return Err(format!(
                    "its view shows {name:?} inside a {around}, where a browser does not leave a heading or a list, and the notes say that it is Markdown"
                ));
            }
            // A parser leaves a heading in a button as it is. But HTML allows none there, and a screen reader says the
            // words of a button as one name.
            if place
                .ancestors
                .iter()
                .any(|tag| tag.eq_ignore_ascii_case("button"))
            {
                return Err(format!(
                    "its view shows {name:?} inside a button, which takes no heading and no list, and the notes say that it is Markdown"
                ));
            }
            // A heading ends the heading that it is written in.
            let parent = place.ancestors.last().map(|tag| tag.to_ascii_lowercase());
            let is_heading = |tag: &String| matches!(tag.as_bytes(), [b'h', b'1'..=b'6']);
            if let Some(parent) = parent.filter(is_heading) {
                return Err(format!(
                    "its view shows {name:?} in a {parent}, where a browser does not leave a heading, and the notes say that it is Markdown"
                ));
            }
            if !slots.contains(&place.slot_id) {
                slots.push(place.slot_id);
            }
        }
        if slots.is_empty() {
            return Err(format!(
                "the notes say that {name:?} is Markdown, and its view shows it nowhere as a text of its own"
            ));
        }
        if let Some((attribute, _)) = all
            .iter()
            .flat_map(|element| &element.bound)
            .find(|(_, slot)| slots.contains(slot))
        {
            return Err(format!(
                "its view binds the attribute {attribute:?} to {name:?}, and the notes say that it is Markdown"
            ));
        }
        found.push((name.to_owned(), slots));
    }
    Ok(found)
}

/// The derived values whose first value is `{"missing": setting}`, each with the setting.
fn missing(shape: &Shape, notes: &Value) -> Result<Vec<(String, String)>, String> {
    let derive = notes.get("derive").and_then(Value::as_object);
    let mut found = Vec::new();
    for (target, rule) in derive.into_iter().flatten() {
        let Some(setting) = rule.pointer("/inPage/missing") else {
            continue;
        };
        let setting = setting.as_str().unwrap_or_default();
        let is_value = shape.settings.iter().any(|each| {
            each.named.name == setting
                && each.source != Source::Action
                && !matches!(
                    each.named.kind,
                    Declared::Child { .. } | Declared::Object(_)
                )
        });
        if !shape.checks || !is_value || target.contains('.') {
            return Err(format!(
                "the notes say that {target:?} is what a check says while {setting:?} is missing. That takes a component with checks, a setting of it that holds a value and is no object, and no row of a list"
            ));
        }
        found.push((target.clone(), setting.to_owned()));
    }
    Ok(found)
}

fn is_marked(element: &MarkupElement<'_>) -> bool {
    element.attributes.iter().any(|(name, _)| *name == CONTROL)
}

/// Whether an element can have a name: a picture, an element without a role, or any other.
fn kind_of(tag: &str) -> u8 {
    let (picture, nameless) = super::accessibility::kind_of(tag);
    u8::from(picture) * 2 + u8::from(nameless)
}

fn facts(element: &MarkupElement<'_>, named: &dyn Fn(u16) -> Option<String>) -> Facts {
    let given = |attribute: &str| {
        let fixed = element
            .attributes
            .iter()
            .find(|(name, _)| *name == attribute);
        let bound = element.bound.iter().find(|(name, _)| *name == attribute);
        match (fixed, bound) {
            (Some((_, value)), _) => Given::Fixed((*value).to_owned()),
            (None, Some((_, slot))) => named(*slot).map_or(Given::Unknown, Given::Bound),
            (None, None) => Given::Nothing,
        }
    };
    Facts {
        tag: element.tag.to_ascii_lowercase(),
        role: given("role"),
        alt: given("alt"),
        own: {
            let fixed = element.attributes.iter().map(|(name, _)| *name);
            let bound = element.bound.iter().map(|(name, _)| *name);
            fixed.chain(bound).map(str::to_ascii_lowercase).collect()
        },
    }
}

/// Whether these names lead to a child position, and then whether it may name several components.
fn child_at(settings: &[Setting], source: &[&str]) -> Option<bool> {
    let (first, rest) = source.split_first()?;
    let setting = settings.iter().find(|each| each.named.name == *first)?;
    if setting.source != Source::Own(false) {
        return None;
    }
    let mut kind = &setting.named.kind;
    for name in rest {
        let fields = match kind {
            Declared::Rows { fields, .. } | Declared::Object(fields) => fields,
            _ => return None,
        };
        kind = &fields.iter().find(|field| field.name == *name)?.kind;
    }
    match kind {
        Declared::Child { several } => Some(*several),
        _ => None,
    }
}

/// The element around a child position in which a browser does not leave a `div` where it was written, if there is
/// one: the table of docs/design/agent-ui/SSR.md, section 2. `ancestors` are the elements around the place, outermost
/// first.
pub(super) fn moved_in<'a>(ancestors: &[&'a str]) -> Option<&'a str> {
    // Where HTML begins again inside an `svg` or a `math`. Whether an `annotation-xml` is one depends on an attribute.
    const HTML_AGAIN: [&str; 7] = ["foreignobject", "desc", "mi", "mo", "mn", "ms", "mtext"];
    const ENDS_P: [&str; 5] = ["button", "object", "td", "th", "caption"];
    let lower: Vec<String> = ancestors
        .iter()
        .map(|tag| tag.to_ascii_lowercase())
        .collect();
    let is = |index: usize, tag: &str| lower[index] == tag;
    // A `title` is text in HTML, and HTML again in an `svg`.
    let in_svg = |index: usize| {
        let around = lower[..index].iter().rev();
        let foreign = around.take_while(|tag| !HTML_AGAIN.contains(&tag.as_str()));
        foreign.clone().any(|tag| tag == "svg")
            && !foreign
                .map_while(|tag| (tag != "svg").then_some(tag))
                .any(|tag| tag == "math")
    };
    let html_again = |index: usize| {
        HTML_AGAIN.contains(&lower[index].as_str()) || (is(index, "title") && in_svg(index))
    };
    let (mut p_ends, mut foreign_ends, mut table_ends) = (false, false, false);
    for index in (0..lower.len()).rev() {
        let tag = lower[index].as_str();
        let found = match tag {
            "textarea" | "select" => true,
            "title" => !in_svg(index),
            "p" => !p_ends,
            "svg" | "math" => !foreign_ends,
            "table" => !table_ends,
            _ => false,
        };
        if found {
            return Some(ancestors[index]);
        }
        if html_again(index) {
            foreign_ends = true;
            p_ends = true;
        }
        if ENDS_P.contains(&tag) {
            p_ends = true;
        }
        if ["td", "th", "caption"].contains(&tag) {
            table_ends = true;
        }
        // Inside a foreign element a `p` or a `table` around it is no matter of HTML's any more.
        if tag == "svg" || tag == "math" {
            p_ends = true;
            table_ends = true;
        }
    }
    None
}

/// Holds what the module declares against the document and the notes, and gives each declared value with its slot.
fn declared(module: &IrModule, shape: &Shape, notes: &Value) -> Result<Vec<(String, u16)>, String> {
    let strings = &module.strings;
    let text = |index: u32| {
        strings
            .get(index)
            .map_err(|error| format!("its view cannot be read. {error}"))
    };
    let part = |name: &str| notes.get(name).and_then(Value::as_object);
    let derived: Vec<&String> = part("derive")
        .into_iter()
        .flatten()
        .map(|(target, _)| target)
        .collect();
    let states = part("state")
        .into_iter()
        .flatten()
        .map(|(name, _)| name.as_str());
    let top = derived
        .iter()
        .filter(|target| !target.contains('.'))
        .map(|target| target.as_str());
    let checked = CHECKED.iter().copied().filter(|_| shape.checks);
    let others: HashSet<&str> = states.chain(top).chain(checked).chain([EVERY]).collect();

    let objects = &module.schema.objects;
    let page = objects.first().ok_or("its view declares no values")?;
    let mut known = HashSet::new();
    for field in page {
        let name = text(field.name)?;
        known.insert(name);
        match shape
            .settings
            .iter()
            .find(|setting| setting.named.name == name)
        {
            Some(setting) => {
                let kind = if setting.source == Source::Action {
                    &Declared::Boolean
                } else {
                    &setting.named.kind
                };
                same_type(module, kind, &field.kind, name, &derived)?;
            }
            None if others.contains(name) => {}
            None => {
                return Err(format!(
                    "its view reads {name:?}, which is no setting of the document and no state or derived value of the notes"
                ));
            }
        }
    }
    let settings = shape
        .settings
        .iter()
        .map(|setting| setting.named.name.as_str());
    if let Some(missing) = settings.chain(others).find(|name| !known.contains(name)) {
        return Err(format!(
            "its view was built without {missing:?}, which the document or the notes have"
        ));
    }
    let mut slots = Vec::new();
    for entry in module.slots.entries() {
        let name = text(entry.name_str_idx)?;
        let is_first = !slots.iter().any(|(known, _): &(String, u16)| known == name);
        if entry.source == SlotSource::Server && known.contains(name) && is_first {
            slots.push((name.to_owned(), entry.slot_id));
        }
    }
    Ok(slots)
}

/// Whether the view was built for a value of this type. `path` is its name, with a dot before each field.
fn same_type(
    module: &IrModule,
    kind: &Declared,
    built: &PropType,
    path: &str,
    derived: &[&String],
) -> Result<(), String> {
    let built = match built {
        PropType::Optional(inner) => inner,
        other => other,
    };
    let other =
        || format!("its view was built for another type of {path:?} than the document declares");
    let fields_of = |index: u16| {
        module
            .schema
            .objects
            .get(usize::from(index))
            .ok_or_else(other)
    };
    let same_fields =
        |own: &[Named], key: Option<&str>, object: &[PropField]| -> Result<(), String> {
            let prefix = format!("{path}.");
            let worked: Vec<&str> = derived
                .iter()
                .filter_map(|target| {
                    let name = target.strip_prefix(prefix.as_str())?;
                    (!name.contains('.')).then_some(name)
                })
                .collect();
            let mut known = HashSet::new();
            for field in object {
                let name = module
                    .strings
                    .get(field.name)
                    .map_err(|error| error.to_string())?;
                known.insert(name);
                match own.iter().find(|each| each.name == name) {
                    Some(each) => same_type(
                        module,
                        &each.kind,
                        &field.kind,
                        &format!("{path}.{name}"),
                        derived,
                    )?,
                    None if Some(name) == key || worked.contains(&name) => {}
                    None => return Err(other()),
                }
            }
            if own.iter().any(|each| !known.contains(each.name.as_str())) {
                return Err(other());
            }
            Ok(())
        };
    let is_same = match (kind, built) {
        (Declared::Text { .. } | Declared::Child { .. }, PropType::String)
        | (Declared::Number | Declared::Integer, PropType::Number)
        | (Declared::Boolean, PropType::Boolean) => true,
        (Declared::Choice(values), PropType::Enum(names)) => {
            let names: Result<HashSet<&str>, _> =
                names.iter().map(|name| module.strings.get(*name)).collect();
            let values: Option<HashSet<&str>> = values.iter().map(Value::as_str).collect();
            names.ok() == values
        }
        (Declared::Choice(values), PropType::Number) => values.iter().all(Value::is_number),
        (Declared::Choice(values), PropType::Boolean) => values.iter().all(Value::is_boolean),
        (Declared::List(item), PropType::Array(built)) => {
            same_type(module, item, built, path, derived)?;
            true
        }
        (Declared::Rows { key, fields }, PropType::Array(built)) => match &**built {
            PropType::Object(index) => {
                // Rows that are keyed by their position have it as `key`.
                same_fields(
                    fields,
                    Some(key.as_deref().unwrap_or("key")),
                    fields_of(*index)?,
                )?;
                true
            }
            _ => false,
        },
        (Declared::Object(fields), PropType::Object(index)) => {
            same_fields(fields, None, fields_of(*index)?)?;
            true
        }
        _ => false,
    };
    if is_same {
        Ok(())
    } else {
        Err(other())
    }
}

#[cfg(test)]
mod tests {
    use super::moved_in;

    #[test]
    fn a_child_position_is_refused_inside_what_a_parser_moves_it_out_of() {
        let moved: [(&[&str], &str); 12] = [
            (&["div", "p"], "p"),
            (&["p", "span"], "p"),
            (&["p", "span", "b"], "p"),
            (&["div", "svg"], "svg"),
            (&["svg", "g"], "svg"),
            (&["math", "mrow"], "math"),
            (&["table"], "table"),
            (&["table", "tbody", "tr"], "table"),
            (&["label", "textarea"], "textarea"),
            (&["title"], "title"),
            (&["select", "option"], "select"),
            (&["math", "annotation-xml"], "math"),
        ];
        for (ancestors, around) in moved {
            assert_eq!(moved_in(ancestors), Some(around), "{ancestors:?}");
        }
        let kept: [&[&str]; 14] = [
            &["div"],
            &["button", "span"],
            &["p", "button"],
            &["p", "object", "span"],
            &["p", "svg", "foreignObject"],
            &["table", "tbody", "tr", "td"],
            &["table", "tr", "th", "span"],
            &["table", "caption"],
            &["p", "table", "td"],
            &["svg", "foreignObject", "div"],
            &["svg", "desc"],
            &["svg", "title"],
            &["math", "mtext"],
            &["math", "mi", "span"],
        ];
        for ancestors in kept {
            assert_eq!(moved_in(ancestors), None, "{ancestors:?}");
        }
        // What ends one search does not end another.
        assert_eq!(moved_in(&["table", "p", "button", "span"]), Some("table"));
        assert_eq!(moved_in(&["svg", "foreignObject", "p", "span"]), Some("p"));
        assert_eq!(moved_in(&["math", "title"]), Some("title"));
    }
}
