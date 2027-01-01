//! What the builders of a catalog are made of, and what their settings take. The feature `build` writes them.
//!
//! A setting takes a value. Where its catalog allows it, it also takes a [`path`] in the data, or a call of one of
//! the catalog's functions: that is a [`Dynamic`].
//!
//! ```
//! # mod basic { include!(concat!(env!("CARGO_MANIFEST_DIR"), "/examples/builders/basic.rs")); }
//! use basic::{call, Button, Text, TextField};
//! use forma_a2ui::typed::{path, Check, Event};
//!
//! let name = TextField::new()
//!     .label("Name")
//!     .value(path("/name"))
//!     .checks([Check::new(call::Required::new().value(path("/name"))).message("Say who you are")]);
//! let save = Button::new()
//!     .child("save_label")
//!     .action(Event::new("save").context("name", path("/name")));
//! ```

use std::convert::Infallible;
#[doc(hidden)]
pub use std::marker::PhantomData;

#[doc(hidden)]
pub use serde_json::Value;
use serde_json::{json, Map};

/// A component with every setting it needs. [`Surface::add`](crate::Surface::add) takes it.
///
/// The builders that are generated from a catalog implement it.
#[diagnostic::on_unimplemented(
    message = "`{Self}` is not a component with every setting it needs",
    note = "each `missing::…` in its type is a required setting that was not given"
)]
pub trait Component {
    /// The catalog that has it.
    const CATALOG_ID: &'static str;
    /// Its name there.
    const NAME: &'static str;
    #[doc(hidden)]
    fn settings(self) -> Settings;
}

/// A call of a catalog's function with every argument it needs.
///
/// The builders that are generated from a catalog implement it.
pub trait Function {
    #[doc(hidden)]
    fn call(self) -> Call;
}

/// Stands in the type of a builder for a required setting that was given.
#[derive(Debug, Clone, Copy)]
pub enum Set {}

/// The settings of a component, or the members of an object in one, by their names in the catalog.
#[doc(hidden)]
#[derive(Debug, Clone, Default)]
pub struct Settings(Map<String, Value>);

impl Settings {
    #[must_use]
    pub fn new() -> Self {
        Self::default()
    }

    #[must_use]
    pub fn with(mut self, name: &str, value: impl Into<Value>) -> Self {
        self.0.insert(name.to_owned(), value.into());
        self
    }

    /// Has the event of `action`, if that was given, carry in `entry` what `setting` was given, or its default.
    #[must_use]
    pub fn carry(
        mut self,
        action: &str,
        entry: &str,
        setting: &str,
        default: Option<Value>,
    ) -> Self {
        let carried = self.0.get(setting).cloned().or(default);
        if let (Some(action), Some(carried)) = (self.0.get_mut(action), carried) {
            action["event"]["context"][entry] = carried;
        }
        self
    }

    /// As they stand on a surface: what is of the surface's own catalog does not name it.
    pub(crate) fn on(mut self, catalog_id: &str, own: Option<&str>) -> Value {
        place_key(&mut self.0);
        let mut whole = Value::Object(self.0);
        if let Some(own) = own {
            leave_out(&mut whole, own);
        }
        if own != Some(catalog_id) {
            whole["@catalogId"] = json!(catalog_id);
        }
        whole
    }
}

impl From<Settings> for Value {
    fn from(settings: Settings) -> Self {
        Self::Object(settings.0)
    }
}

/// Takes the surface's own catalog out of the calls in a value.
fn leave_out(value: &mut Value, own: &str) {
    match value {
        Value::Array(items) => items.iter_mut().for_each(|item| leave_out(item, own)),
        Value::Object(object) => {
            if object.contains_key("@call") && object.get("catalogId").is_some_and(|id| id == own) {
                object.remove("catalogId");
            }
            object.values_mut().for_each(|item| leave_out(item, own));
        }
        _ => {}
    }
}

/// A setting that takes a value of the kind `T`, a [`path`] in the data, or a call.
///
/// | `T` | Values |
/// |---|---|
/// | `String` | `&str`, `String`, `&String` |
/// | [`Number`], [`Integer`], `bool` | Rust's own |
/// | [`List`] | A `Vec` or an array of what its items take |
/// | [`Json`] | Any of them, and a `serde_json::Value` |
/// | A type of the catalog | That type |
#[derive(Debug, Clone)]
pub struct Dynamic<T> {
    json: Value,
    holds: PhantomData<T>,
}

impl<T> Dynamic<T> {
    #[doc(hidden)]
    pub fn of(value: impl Into<Value>) -> Self {
        Self {
            json: value.into(),
            holds: PhantomData,
        }
    }
}

impl<T> From<Dynamic<T>> for Value {
    fn from(dynamic: Dynamic<T>) -> Self {
        dynamic.json
    }
}

/// A place in the data, from [`path`].
#[derive(Debug, Clone)]
pub struct Path(String);

/// A place in the data, as a JSON Pointer: `/orders/total`. Inside a list template it may start at the row: `total`.
pub fn path(pointer: impl Into<String>) -> Path {
    Path(pointer.into())
}

impl Path {
    /// The list at this path, with each item drawn as the component `component_id`: the standard's template.
    pub fn each(self, component_id: impl Into<String>) -> Children {
        Children(json!({ "componentId": component_id.into(), "path": self.0 }))
    }
}

/// Where a template carries the key of its rows until the component that holds it is put on a surface.
const KEY: &str = "dev_getforma_key";

impl Children {
    /// Says which member of a row tells it from the others, as a path from the row: `path("/orders").each("order").key("id")`.
    /// A page then keeps what a person is doing in a row when the list changes its order. Without it rows are matched
    /// by their place.
    ///
    /// The hint is Forma's addition to the standard, and it stands on the component that holds the template, in its
    /// `@metadata`: the builder of that component writes it there. Children that are a list of ids have no rows, and
    /// stay as they are.
    #[must_use]
    pub fn key(mut self, member: impl Into<String>) -> Self {
        if let Some(template) = self.0.as_object_mut() {
            template.insert(
                KEY.to_owned(),
                json!({ "version": 1, "path": member.into() }),
            );
        }
        self
    }
}

/// Puts the key of a template's rows where a page reads it: into the metadata of the component that holds the template.
fn place_key(settings: &mut Map<String, Value>) {
    let templates = settings.values_mut().filter_map(Value::as_object_mut);
    let keys: Vec<Value> = templates
        .filter_map(|template| template.remove(KEY))
        .collect();
    if let Some(key) = keys.into_iter().next() {
        settings.insert(
            "@metadata".to_owned(),
            json!({ "extensions": { KEY: key } }),
        );
    }
}

impl From<Path> for Value {
    fn from(path: Path) -> Self {
        json!({ "@path": path.0 })
    }
}

impl<T> From<Path> for Dynamic<T> {
    fn from(path: Path) -> Self {
        Self::of(path)
    }
}

/// A call of a function. What a [`Function`] is turned into.
#[derive(Debug, Clone)]
pub struct Call(Value);

impl Call {
    #[doc(hidden)]
    #[must_use]
    pub fn new(catalog_id: &str, name: &str, arguments: Option<Settings>) -> Self {
        let mut call = json!({ "@call": name, "catalogId": catalog_id });
        if let Some(arguments) = arguments {
            call["args"] = arguments.into();
        }
        Self(call)
    }
}

/// The position of the row in its list, counted from `first`: the standard's own function `@index`. It has a
/// meaning only inside a list template.
pub fn index(first: impl Into<Dynamic<Number>>) -> Call {
    Call(json!({ "@call": "@index", "args": { "offset": first.into().json } }))
}

impl<F: Function> From<F> for Call {
    fn from(function: F) -> Self {
        function.call()
    }
}

impl From<Call> for Value {
    fn from(call: Call) -> Self {
        call.0
    }
}

impl<T> From<Call> for Dynamic<T> {
    fn from(call: Call) -> Self {
        Self::of(call)
    }
}

impl<T, F: Function> From<F> for Dynamic<T> {
    fn from(function: F) -> Self {
        Self::of(function.call())
    }
}

/// Any number.
#[derive(Debug, Clone)]
pub struct Number(Value);

/// A whole number.
#[derive(Debug, Clone)]
pub struct Integer(Value);

/// Any value. A name in it that starts with an `@` is data, never a binding: the standard writes it with two.
#[derive(Debug, Clone)]
pub struct Json(Value);

impl From<Value> for Json {
    fn from(value: Value) -> Self {
        Self(as_data(value))
    }
}

impl From<Value> for Dynamic<Json> {
    fn from(value: Value) -> Self {
        Self::of(as_data(value))
    }
}

fn as_data(value: Value) -> Value {
    match value {
        Value::Array(items) => items.into_iter().map(as_data).collect(),
        Value::Object(object) => {
            let members = object.into_iter().map(|(name, value)| {
                let name = if name.starts_with('@') {
                    format!("@{name}")
                } else {
                    name
                };
                (name, as_data(value))
            });
            Value::Object(members.collect())
        }
        value => value,
    }
}

macro_rules! kinds {
    ($($kind:ident)*) => {$(
        impl From<$kind> for Value {
            fn from(it: $kind) -> Self {
                it.0
            }
        }
    )*};
}
kinds! { Number Integer Json Children Action }

macro_rules! dynamic {
    ($kind:ty: $($from:ty)*) => {$(
        impl From<$from> for Dynamic<$kind> {
            fn from(value: $from) -> Self {
                Self::of(value)
            }
        }
    )*};
}
macro_rules! plain {
    ($kind:ident: $($from:ty)*) => {
        $(impl From<$from> for $kind {
            fn from(value: $from) -> Self {
                Self(value.into())
            }
        })*
        dynamic! { $kind: $($from)* }
    };
}
dynamic! { String: &str String }
dynamic! { bool: bool }
dynamic! { Children: Children }
dynamic! { Action: Action }
dynamic! { Check: Check }
dynamic! { Accessibility: Accessibility }
plain! { Integer: i8 i16 i32 i64 isize u8 u16 u32 u64 usize }
plain! { Number: i8 i16 i32 i64 isize u8 u16 u32 u64 usize f64 }
plain! { Json: i8 i16 i32 i64 isize u8 u16 u32 u64 usize f64 bool &str String }

// The common case in a list of rows: `.text(&row.name)`.
impl From<&String> for Dynamic<String> {
    fn from(value: &String) -> Self {
        value.as_str().into()
    }
}

impl From<&String> for Json {
    fn from(value: &String) -> Self {
        value.as_str().into()
    }
}

impl From<&String> for Dynamic<Json> {
    fn from(value: &String) -> Self {
        value.as_str().into()
    }
}

/// A list of what `T` takes.
#[derive(Debug, Clone)]
pub struct List<T> {
    items: Vec<Value>,
    hold: PhantomData<T>,
}

impl<T: Into<Value>> List<T> {
    fn of(items: impl IntoIterator<Item = impl Into<T>>) -> Self {
        Self {
            items: items.into_iter().map(|item| item.into().into()).collect(),
            hold: PhantomData,
        }
    }
}

impl<T: Into<Value>, U: Into<T>> From<Vec<U>> for List<T> {
    fn from(items: Vec<U>) -> Self {
        Self::of(items)
    }
}

impl<T: Into<Value>, U: Into<T>, const N: usize> From<[U; N]> for List<T> {
    fn from(items: [U; N]) -> Self {
        Self::of(items)
    }
}

impl<T: Into<Value>, U: Into<T>> From<Vec<U>> for Dynamic<List<T>> {
    fn from(items: Vec<U>) -> Self {
        Self::of(List::<T>::of(items))
    }
}

impl<T: Into<Value>, U: Into<T>, const N: usize> From<[U; N]> for Dynamic<List<T>> {
    fn from(items: [U; N]) -> Self {
        Self::of(List::<T>::of(items))
    }
}

impl<T> From<List<T>> for Value {
    fn from(list: List<T>) -> Self {
        Self::Array(list.items)
    }
}

/// The children of a component: a list of their ids, or [`Path::each`].
#[derive(Debug, Clone)]
pub struct Children(Value);

impl<U: Into<String>> From<Vec<U>> for Children {
    fn from(ids: Vec<U>) -> Self {
        Self(List::<String>::of(ids).into())
    }
}

impl<U: Into<String>, const N: usize> From<[U; N]> for Children {
    fn from(ids: [U; N]) -> Self {
        Self(List::<String>::of(ids).into())
    }
}

/// What happens when a person uses a component: an [`Event`] for this server, or a call that the page runs.
#[derive(Debug, Clone)]
pub struct Action(Value);

impl From<Event> for Action {
    fn from(event: Event) -> Self {
        Self(event.into())
    }
}

impl From<Call> for Action {
    fn from(call: Call) -> Self {
        Self(json!({ "functionCall": call.0 }))
    }
}

impl<F: Function> From<F> for Action {
    fn from(function: F) -> Self {
        function.call().into()
    }
}

/// An event for this server. [`decode_action`](crate::decode_action) reads it when it comes back.
#[derive(Debug, Clone)]
pub struct Event {
    name: String,
    user_message: Option<Value>,
    context: Settings,
}

impl Event {
    /// An event with this name.
    pub fn new(name: impl Into<String>) -> Self {
        Self {
            name: name.into(),
            user_message: None,
            context: Settings::new(),
        }
    }

    /// Something it carries. What is at a path is read when the person acts.
    #[must_use]
    pub fn context(self, entry: &str, value: impl Into<Dynamic<Json>>) -> Self {
        self.with(entry, value.into())
    }

    /// What the person did, in words.
    #[must_use]
    pub fn user_message(mut self, message: impl Into<Dynamic<String>>) -> Self {
        self.user_message = Some(message.into().json);
        self
    }

    #[doc(hidden)]
    #[must_use]
    pub fn with(mut self, entry: &str, value: impl Into<Value>) -> Self {
        self.context = self.context.with(entry, value);
        self
    }
}

impl From<Event> for Value {
    fn from(event: Event) -> Self {
        let mut body = json!({ "name": event.name });
        if let Some(message) = event.user_message {
            body["userMessage"] = message;
        }
        if !event.context.0.is_empty() {
            body["context"] = event.context.into();
        }
        json!({ "event": body })
    }
}

/// A rule that what a person enters is held to in the page.
#[derive(Debug, Clone)]
pub struct Check(Settings);

impl Check {
    /// It holds while this is true: a [`path`], or a call such as the Basic Catalog's `required`.
    pub fn new(condition: impl Into<Dynamic<Infallible>>) -> Self {
        Self(Settings::new().with("condition", condition.into()))
    }

    /// What the person is told when it does not hold.
    #[must_use]
    pub fn message(self, message: impl Into<String>) -> Self {
        Self(self.0.with("message", message.into()))
    }
}

impl From<Check> for Value {
    fn from(check: Check) -> Self {
        check.0.into()
    }
}

/// What assistive technology is told of a component.
#[derive(Debug, Clone, Default)]
pub struct Accessibility(Settings);

impl Accessibility {
    /// Nothing yet.
    #[must_use]
    pub fn new() -> Self {
        Self::default()
    }

    /// Its name, in one to three words.
    #[must_use]
    pub fn label(self, label: impl Into<Dynamic<String>>) -> Self {
        Self(self.0.with("label", label.into()))
    }

    /// More about it, such as what it does or what may be entered.
    #[must_use]
    pub fn description(self, description: impl Into<Dynamic<String>>) -> Self {
        Self(self.0.with("description", description.into()))
    }

    /// Whether a change in it is announced.
    #[must_use]
    pub fn live(self, live: Live) -> Self {
        let live = match live {
            Live::Off => "off",
            Live::Polite => "polite",
            Live::Assertive => "assertive",
        };
        Self(self.0.with("live", live))
    }

    /// Hides it and what is in it from assistive technology.
    #[must_use]
    pub fn hidden(self, hidden: impl Into<Dynamic<bool>>) -> Self {
        Self(self.0.with("hidden", hidden.into()))
    }
}

/// How a change is announced.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Live {
    /// Not at all. The default.
    Off,
    /// When the person pauses.
    Polite,
    /// At once.
    Assertive,
}

impl From<Accessibility> for Value {
    fn from(accessibility: Accessibility) -> Self {
        accessibility.0.into()
    }
}
