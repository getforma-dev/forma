//! Rust builders written from a catalog, for a build script. The feature `build`.
//!
//! One catalog document goes in, and one Rust file comes out, with a builder for each component and function. What
//! is not in the catalog has no name in the file, so the compiler refuses it.
//!
//! ```no_run
//! // build.rs, with forma-a2ui and its feature `build` under [build-dependencies]
//! use std::path::PathBuf;
//!
//! fn main() -> std::io::Result<()> {
//!     let out = PathBuf::from(std::env::var_os("OUT_DIR").unwrap_or_default());
//!     forma_a2ui::build::write_builders("catalogs/reports/generated/catalog.json", out.join("reports.rs"))
//! }
//! ```
//!
//! ```ignore
//! mod reports {
//!     include!(concat!(env!("OUT_DIR"), "/reports.rs"));
//! }
//! ```
//!
//! These lines use the Basic Catalog, and the examples below break one word of them at a time.
//!
//! ```
//! # mod basic { include!(concat!(env!("CARGO_MANIFEST_DIR"), "/examples/builders/basic.rs")); }
//! # fn main() -> Result<(), Vec<forma_a2ui::Problem>> {
//! # let document = include_str!(concat!(env!("CARGO_MANIFEST_DIR"), "/../../spec/vendor/a2ui/upstream/catalogs/basic/v1/catalog.json"));
//! # let catalogs = [std::sync::Arc::new(forma_a2ui::Catalog::from_json(&serde_json::from_str(document).unwrap()).unwrap())];
//! use basic::{call, Text, TextVariant};
//! use forma_a2ui::{typed::path, Surface};
//!
//! let mut surface = Surface::new("order", &catalogs)?;
//! let total = call::FormatCurrency::new().value(path("/total")).currency("EUR");
//! surface.add("root", Text::new().text(total).variant(TextVariant::Caption))?;
//! # assert!(surface.paint().is_ok());
//! # Ok(())
//! # }
//! ```
//!
//! | In the catalog | In Rust |
//! |---|---|
//! | A component `SummaryTable` | `SummaryTable::new()`, with a method for each setting |
//! | An object, or an item of a list, in its setting `rows` | `SummaryTableRows::new()`, with a method for each member |
//! | A choice in the member `tone` of that | The enum `SummaryTableRowsTone` |
//! | The event that is declared for its setting `select` | `SummaryTableSelect::new()` |
//! | A type under `$defs` | A type with its name |
//! | A function `formatDate` | `call::FormatDate::new()`, with a method for each argument |
//! | A setting `type`, `self` or `new` | `r#type`, `self_`, `new_`: a keyword is raw, and a name that is taken gets an underscore |
//! | A choice `16:9` | `_16_9` |
//!
//! **A required setting that was forgotten does not compile**: a builder carries in its type which ones are missing,
//! and only a finished one is a [`Component`](crate::typed::Component). Settings are given by name and never by
//! position, so that a setting that is renamed in the catalog is found too.
//!
//! What a type cannot say is found by [`Surface::add`](crate::Surface::add), before anything is sent: a range, a
//! format, a list that may not be empty, a choice that is not between texts, or a pattern of `regex` that a page
//! refuses to run.
//!
//! Two forms have no builder and take any JSON: an object whose members depend on a `oneOf`, an `anyOf` or an `if`,
//! beside those that it always has or beside another such choice, and a type that holds itself and is not one object.
//! A value there cannot hold a path or a call. Write a component that needs one with
//! [`Surface::component`](crate::Surface::component).
//!
//! A function whose arguments depend on a choice has a method for each that it always has, and `arg(name, value)` for
//! the others. A component has methods only for the settings that it always has.

mod names;
mod shape;

use std::collections::BTreeMap;
use std::path::Path;
use std::{fs, io};

use serde_json::Value;

use crate::catalog::{Catalog, CatalogError};
use names::{camel, code, prose};
use shape::{Carried, Form, Kind, Module, Name, Setting, Shapes, Type};

/// The builders of a catalog document, as the text of a Rust file.
///
/// The same document gives the same text. How it is laid out, and the order of its members, changes nothing.
///
/// # Errors
///
/// What [`Catalog::from_json`] refuses. A name that no Rust name can be made from, and two that would get the
/// same one. Two that differ only in how Unicode writes the same letters are not told apart here: the compiler refuses
/// their file.
pub fn builders(document: &Value) -> Result<String, CatalogError> {
    let catalog = Catalog::from_json(document)?;
    let shapes = Shapes::of(document, &catalog)?;
    let mut file = File::default();
    file.catalog(catalog.id(), &shapes);
    Ok(file.text)
}

/// For a build script: reads a catalog document and writes its [`builders`] to a file, unless they are there already.
///
/// Cargo runs the script again when the document changes.
///
/// # Errors
///
/// A file that cannot be read or written, and what [`builders`] refuses, with the path of the document.
#[allow(clippy::print_stdout)] // it is how a build script speaks to Cargo
pub fn write_builders(document: impl AsRef<Path>, to: impl AsRef<Path>) -> io::Result<()> {
    let (document, to) = (document.as_ref(), to.as_ref());
    println!("cargo:rerun-if-changed={}", document.display());
    let invalid = |says: String| {
        let says = format!("{}: {says}", document.display());
        io::Error::new(io::ErrorKind::InvalidData, says)
    };
    let text = fs::read_to_string(document).map_err(|error| {
        io::Error::new(error.kind(), format!("{}: {error}", document.display()))
    })?;
    let read = serde_json::from_str(&text).map_err(|error| invalid(error.to_string()))?;
    let code = builders(&read).map_err(|error| invalid(error.to_string()))?;
    if fs::read(to).is_ok_and(|there| there == code.as_bytes()) {
        return Ok(());
    }
    fs::write(to, code)
}

/// What generated names do that hand-written ones would not, and what an application leaves unused.
const LINTS: &str =
    "dead_code, unreachable_pub, unused_imports, clippy::enum_variant_names, clippy::new_without_default, \
                     clippy::should_implement_trait, clippy::type_complexity, clippy::wrong_self_convention";

/// The file as it is written.
#[derive(Default)]
struct File {
    text: String,
    depth: usize,
}

impl File {
    fn line(&mut self, line: &str) {
        if !line.is_empty() {
            self.text.extend(std::iter::repeat_n("    ", self.depth));
            self.text.push_str(line);
        }
        self.text.push('\n');
    }

    fn open(&mut self, line: &str) {
        self.line(line);
        self.depth += 1;
    }

    fn close(&mut self) {
        self.depth -= 1;
        self.line("}");
    }

    fn comment(&mut self, paragraphs: &[String]) {
        for (at, paragraph) in paragraphs.iter().filter(|it| !it.is_empty()).enumerate() {
            if at > 0 {
                self.line("///");
            }
            for line in paragraph.lines() {
                self.line(format!("/// {line}").trim_end());
            }
        }
    }

    fn catalog(&mut self, id: &str, shapes: &Shapes<'_>) {
        self.line("// Generated by forma_a2ui::build from a catalog document. Do not edit.");
        self.line("");
        self.line("#[allow(unused_imports, unreachable_pub)]");
        self.line("pub use builders::*;");
        self.line("");
        self.line(&format!("#[allow({LINTS})]"));
        self.line("#[rustfmt::skip]");
        self.open("mod builders {");
        self.line("use ::forma_a2ui::typed as a2ui;");
        self.line("");
        self.line("/// The catalog these builders are of.");
        self.line(&format!("pub const CATALOG_ID: &str = {id:?};"));
        let within = |module| {
            shapes
                .types
                .iter()
                .filter(move |it| it.name.module == module)
        };
        for each in within(Module::Top) {
            self.one(each, shapes);
        }
        if within(Module::Call).next().is_some() {
            self.line("");
            self.line("/// Calls of the catalog's functions.");
            self.open("pub mod call {");
            self.line("use super::{a2ui, missing, CATALOG_ID};");
            for each in within(Module::Call) {
                self.one(each, shapes);
            }
            self.close();
        }
        let required = shapes.types.iter().flat_map(|it| &it.settings);
        let required = required.filter(|it| it.required);
        let required: BTreeMap<String, &str> =
            required.map(|it| (marker(it), it.name.as_str())).collect();
        self.line("");
        self.line("/// Each stands in the type of a builder while a required setting of that name is missing.");
        self.open("pub mod missing {");
        for (at, (marker, name)) in required.iter().enumerate() {
            if at > 0 {
                self.line("");
            }
            self.line(&format!("/// {}.", code(name)));
            self.line("#[derive(Debug, Clone)]");
            self.line(&format!("pub enum {marker} {{}}"));
        }
        self.close();
        self.close();
    }

    fn one(&mut self, each: &Type<'_>, shapes: &Shapes<'_>) {
        self.line("");
        match &each.form {
            Form::Choice(choices) => self.choice(each, choices),
            Form::Union(kinds) => self.union(each, kinds),
            _ => self.builder(each),
        }
        let ident = &each.name.ident;
        if shapes.bound.contains(&each.name) {
            self.line("");
            self.open(&format!("impl From<{ident}> for a2ui::Dynamic<{ident}> {{"));
            self.open(&format!("fn from(value: {ident}) -> Self {{"));
            self.line("Self::of(value)");
            self.close();
            self.close();
        }
    }

    fn choice(&mut self, each: &Type<'_>, choices: &[(String, String)]) {
        let ident = &each.name.ident;
        self.comment(&[summary(each)]);
        self.line("#[derive(Debug, Clone, Copy, PartialEq, Eq)]");
        self.open(&format!("pub enum {ident} {{"));
        for (choice, variant) in choices {
            self.comment(&[code(choice) + "."]);
            self.line(&format!("{variant},"));
        }
        self.close();
        self.line("");
        self.open(&format!("impl From<{ident}> for a2ui::Value {{"));
        self.open(&format!("fn from(choice: {ident}) -> Self {{"));
        self.open("Self::from(match choice {");
        for (choice, variant) in choices {
            self.line(&format!("{ident}::{variant} => {choice:?},"));
        }
        self.depth -= 1;
        self.line("})");
        self.close();
        self.close();
    }

    /// A type that is made from a value of each kind.
    fn union(&mut self, each: &Type<'_>, kinds: &[Kind]) {
        let ident = &each.name.ident;
        let module = each.name.module;
        let call = "A call stands in `Call::from`, of `forma_a2ui::typed`.".to_owned();
        let call = kinds.contains(&Kind::Call).then_some(call);
        self.comment(&[summary(each), call.unwrap_or_default()]);
        self.line("#[derive(Debug, Clone)]");
        self.line(&format!("pub struct {ident}(a2ui::Value);"));
        self.line("");
        self.open(&format!("impl From<{ident}> for a2ui::Value {{"));
        self.open(&format!("fn from(value: {ident}) -> Self {{"));
        self.line("value.0");
        self.close();
        self.close();
        let numbers = kinds.contains(&Kind::Number);
        let mut lists = kinds.iter().filter(|it| matches!(it, Kind::List(_)));
        // Lists of several kinds are told apart by the check of the surface.
        let any = Kind::List(Box::new(Kind::Json));
        let list = match (lists.next(), lists.next()) {
            (Some(_), Some(_)) => Some(&any),
            (list, _) => list,
        };
        for kind in kinds.iter().filter(|it| !matches!(it, Kind::List(_))) {
            let from: &[&str] = match kind {
                Kind::Text => &["&str", "&String", "String"],
                Kind::Integer if numbers => &[],
                Kind::Integer => &WHOLE,
                Kind::Number => &NUMBERS,
                Kind::Json => &["a2ui::Value"],
                _ => &[&rust(kind, module)],
            };
            for from in from {
                self.from(ident, "", from, &rust(kind, module));
            }
        }
        if let Some(Kind::List(items)) = list {
            let (items, list) = (
                rust(items, module),
                rust(&Kind::List(items.clone()), module),
            );
            self.from(ident, &format!("<T: Into<{items}>>"), "Vec<T>", &list);
            self.from(
                ident,
                &format!("<T: Into<{items}>, const N: usize>"),
                "[T; N]",
                &list,
            );
        }
    }

    /// Has the type `ident` made from a value of the type `from`, which is one of the kind `kind`.
    fn from(&mut self, ident: &str, generics: &str, from: &str, kind: &str) {
        self.line("");
        self.open(&format!("impl{generics} From<{from}> for {ident} {{"));
        self.open(&format!("fn from(value: {from}) -> Self {{"));
        self.line(&if from == kind {
            "Self(value.into())".to_owned()
        } else {
            format!("Self({}::from(value).into())", kind.replacen('<', "::<", 1))
        });
        self.close();
        self.close();
    }

    /// A builder: a component, a function, an object or an event.
    fn builder(&mut self, each: &Type<'_>) {
        let ident = &each.name.ident;
        let event = matches!(each.form, Form::Event(_));
        let base = if event {
            "a2ui::Event"
        } else {
            "a2ui::Settings"
        };
        let missing = each.settings.iter().filter(|it| it.required).map(marker);
        let missing: Vec<String> = missing.map(|it| format!("missing::{it}")).collect();
        // One for each required setting, which says whether that was given.
        let parameters: Vec<String> = (1..=missing.len()).map(|at| format!("R{at}")).collect();

        self.comment(&[summary(each), places(each.about)]);
        self.line("#[derive(Debug, Clone)]");
        let new = if event {
            format!("{base}::new({:?})", each.called)
        } else {
            format!("{base}::new()")
        };
        if missing.is_empty() {
            self.line(&format!("pub struct {ident}({base});"));
            self.line("");
            self.open(&format!("impl {ident} {{"));
            self.line("/// With no setting yet.");
            self.open("pub fn new() -> Self {");
            self.line(&format!("Self({new})"));
        } else {
            let given = parameters.iter().map(|it| format!("{it} = a2ui::Set"));
            let given = generic(&given.collect::<Vec<_>>());
            let state = parameters.join(", ") + if parameters.len() == 1 { "," } else { "" };
            self.line(&format!(
                "pub struct {ident}{given}({base}, a2ui::PhantomData<({state})>);"
            ));
            self.line("");
            self.open(&format!("impl {ident}{} {{", generic(&missing)));
            self.line("/// With its required settings still to be given.");
            self.open("pub fn new() -> Self {");
            self.line(&format!("Self({new}, a2ui::PhantomData)"));
        }
        self.close();
        self.close();
        self.methods(each, &parameters);
        self.line("");
        self.finished(each);
    }

    /// A method for each setting, the required ones first, in the order of the parameters.
    fn methods(&mut self, each: &Type<'_>, parameters: &[String]) {
        let ident = &each.name.ident;
        let kept = if parameters.is_empty() {
            ""
        } else {
            ", self.1"
        };
        let mut methods: Vec<Vec<String>> = Vec::new();
        for (at, setting) in each.settings.iter().enumerate() {
            let takes = rust(&setting.kind, each.name.module);
            let head = format!("pub fn {}(self, value: impl Into<{takes}>)", setting.method);
            let with = format!("self.0.with({:?}, value.into())", setting.name);
            let mut given = parameters.to_vec();
            let (gives, body) = match given.get_mut(at) {
                Some(slot) => {
                    *slot = "a2ui::Set".to_owned();
                    let body = format!("{ident}({with}, a2ui::PhantomData)");
                    (format!("{ident}{}", generic(&given)), body)
                }
                None => ("Self".to_owned(), format!("Self({with}{kept})")),
            };
            methods.push(vec![
                about(setting),
                notes(setting),
                format!("{head} -> {gives} {{"),
                body,
            ]);
        }
        let mut more = |says: &str, head: &str, body: &str| {
            let head = format!("pub fn {head} -> Self {{");
            let body = format!("Self(self.0.{body}{kept})");
            methods.push(vec![says.to_owned(), String::new(), head, body]);
        };
        match &each.form {
            Form::Component { checks, .. } => {
                if *checks {
                    more(
                        "The rules that what a person enters is held to.",
                        "checks(self, value: impl Into<a2ui::List<a2ui::Check>>)",
                        "with(\"@checks\", value.into())",
                    );
                }
                more(
                    "What assistive technology is told of it.",
                    "accessibility(self, value: impl Into<a2ui::Accessibility>)",
                    "with(\"@accessibility\", value.into())",
                );
            }
            Form::Function { open: true, .. } => more(
                "An argument by its name, for one that has no method here.",
                "arg(self, name: &str, value: impl Into<a2ui::Dynamic<a2ui::Json>>)",
                "with(name, value.into())",
            ),
            Form::Event(_) => more(
                "What the person did, in words.",
                "user_message(self, value: impl Into<a2ui::Dynamic<String>>)",
                "user_message(value)",
            ),
            _ => {}
        }
        if methods.is_empty() {
            return;
        }
        self.line("");
        self.open(&format!("impl{0} {ident}{0} {{", generic(parameters)));
        for (at, method) in methods.iter().enumerate() {
            let [about, notes, head, body] = method.as_slice() else {
                continue;
            };
            if at > 0 {
                self.line("");
            }
            self.comment(&[about.clone(), notes.clone()]);
            self.open(head);
            self.line(body);
            self.close();
        }
        self.close();
    }

    /// What a builder is once it has every required setting.
    fn finished(&mut self, each: &Type<'_>) {
        let ident = &each.name.ident;
        let called = &each.called;
        match &each.form {
            Form::Component { carried, .. } => {
                self.open(&format!("impl a2ui::Component for {ident} {{"));
                self.line("const CATALOG_ID: &'static str = CATALOG_ID;");
                self.line(&format!("const NAME: &'static str = {called:?};"));
                self.open("fn settings(self) -> a2ui::Settings {");
                let carry = carried.iter().map(|it| {
                    let default = it.default.as_ref().map_or("None".to_owned(), literal);
                    let Carried {
                        action,
                        entry,
                        setting,
                        ..
                    } = it;
                    format!(".carry({action:?}, {entry:?}, {setting:?}, {default})")
                });
                self.line(&format!("self.0{}", carry.collect::<String>()));
            }
            Form::Function { arguments, .. } => {
                self.open(&format!("impl a2ui::Function for {ident} {{"));
                self.open("fn call(self) -> a2ui::Call {");
                let arguments = if *arguments { "Some(self.0)" } else { "None" };
                self.line(&format!(
                    "a2ui::Call::new(CATALOG_ID, {called:?}, {arguments})"
                ));
            }
            _ => {
                self.open(&format!("impl From<{ident}> for a2ui::Value {{"));
                self.open(&format!("fn from(value: {ident}) -> Self {{"));
                self.line("value.0.into()");
            }
        }
        self.close();
        self.close();
    }
}

const WHOLE: [&str; 10] = [
    "i8", "i16", "i32", "i64", "isize", "u8", "u16", "u32", "u64", "usize",
];
const NUMBERS: [&str; 11] = [
    "i8", "i16", "i32", "i64", "isize", "u8", "u16", "u32", "u64", "usize", "f64",
];

fn generic(parameters: &[String]) -> String {
    if parameters.is_empty() {
        return String::new();
    }
    format!("<{}>", parameters.join(", "))
}

/// A JSON value as an optional one in Rust.
fn literal(value: &Value) -> String {
    let rust = match value {
        Value::String(text) => format!("{text:?}"),
        Value::Number(number) if number.is_i64() => format!("{number}_i64"),
        Value::Number(number) if number.is_u64() => format!("{number}_u64"),
        Value::Number(number) => format!("{number}_f64"),
        Value::Bool(truth) => truth.to_string(),
        other => {
            let text = other.to_string();
            return format!(
                "{text:?}.parse().ok().map(|it: a2ui::Value| a2ui::Json::from(it).into())"
            );
        }
    };
    format!("Some(a2ui::Value::from({rust}))")
}

fn summary(each: &Type<'_>) -> String {
    let called = code(&each.called);
    described(&[each.about]).unwrap_or_else(|| match &each.form {
        Form::Component { .. } => format!("The component {called}."),
        Form::Function { .. } => format!("A call of the function {called}."),
        Form::Event(carries) => {
            let carries = carries.iter().map(|(entry, setting)| {
                format!(
                    " As {} it carries what {} is given.",
                    code(entry),
                    code(setting)
                )
            });
            format!("The event {called}.{}", carries.collect::<String>())
        }
        _ => format!("What stands at {called} in the catalog."),
    })
}

fn about(setting: &Setting<'_>) -> String {
    described(&setting.about).unwrap_or_else(|| format!("The setting {}.", code(&setting.name)))
}

fn notes(setting: &Setting<'_>) -> String {
    let default = setting
        .default()
        .map(|it| format!("When it is left out: {}.", code(&it.to_string())));
    let format = setting.about.first().and_then(|it| format_of(it));
    let format = format.map(|it| format!("Its format is {}.", code(it)));
    let required = setting.required.then(|| "Required.".to_owned());
    let notes = [required, default, format].into_iter().flatten();
    notes.collect::<Vec<_>>().join(" ")
}

/// The name of a required setting as it stands in the type of a builder.
fn marker(setting: &Setting<'_>) -> String {
    camel(&setting.name).unwrap_or_default()
}

fn rust(kind: &Kind, module: Module) -> String {
    let own = |name: &Name| match (module, name.module) {
        (Module::Call, Module::Top) => format!("super::{}", name.ident),
        _ => name.ident.clone(),
    };
    match kind {
        Kind::Text => "String".to_owned(),
        Kind::Boolean => "bool".to_owned(),
        Kind::Number => "a2ui::Number".to_owned(),
        Kind::Integer => "a2ui::Integer".to_owned(),
        Kind::Json => "a2ui::Json".to_owned(),
        Kind::Path => "a2ui::Path".to_owned(),
        Kind::Call => "a2ui::Call".to_owned(),
        Kind::Children => "a2ui::Children".to_owned(),
        Kind::Action => "a2ui::Action".to_owned(),
        Kind::Check => "a2ui::Check".to_owned(),
        Kind::Accessibility => "a2ui::Accessibility".to_owned(),
        Kind::List(items) => format!("a2ui::List<{}>", rust(items, module)),
        Kind::Dynamic(kind) => format!("a2ui::Dynamic<{}>", rust(kind, module)),
        Kind::Own(name) => own(name),
    }
}

/// The first of these schemas that says something of itself.
fn described(about: &[&Value]) -> Option<String> {
    let text = about
        .iter()
        .find_map(|it| it.get("description")?.as_str())?;
    let text = prose(text).join("\n");
    (!text.is_empty()).then_some(text)
}

fn format_of(schema: &Value) -> Option<&str> {
    let members = schema
        .get("oneOf")
        .and_then(Value::as_array)
        .into_iter()
        .flatten();
    std::iter::once(schema)
        .chain(members)
        .find_map(|it| it.get("format")?.as_str())
}

/// Where a component may sit, and what may sit in it.
fn places(about: &Value) -> String {
    let rules = [
        ("allowedParents", "Sits only in"),
        ("allowedChildren", "Holds only"),
    ];
    let rules = rules.into_iter().filter_map(|(key, says)| {
        let names = about.get(key)?.as_array()?.iter().filter_map(Value::as_str);
        let names: Vec<String> = names.map(code).collect();
        Some(format!("{says}: {}.", names.join(", ")))
    });
    rules.collect::<Vec<_>>().join(" ")
}

// Its sentences hold blocks of code that fail when they run. rustdoc must find none.
#[cfg(doctest)]
extern crate self as forma_a2ui;
#[cfg(doctest)]
mod names_and_sentences {
    include!("../tests/builders/names.rs");
}

/// What the types refuse. Each example is the first one with one thing wrong.
#[cfg(doctest)]
mod refused {
    macro_rules! examples {
        ($($name:ident, $fence:literal, $line:literal;)*) => {$(
            #[doc = concat!("```", $fence, r#"
mod basic { include!(concat!(env!("CARGO_MANIFEST_DIR"), "/examples/builders/basic.rs")); }
mod data { include!(concat!(env!("CARGO_MANIFEST_DIR"), "/examples/builders/data.rs")); }
mod reports { include!(concat!(env!("CARGO_MANIFEST_DIR"), "/tests/builders/reports.rs")); }
use basic::*;
use forma_a2ui::{typed::{path, Event}, Problem, Surface};
use reports::{SummaryTable, SummaryTableRows, SummaryTableSelect};
fn draw(surface: &mut Surface, rows: Vec<SummaryTableRows>) -> Result<&mut Surface, Vec<Problem>> {
"#, $line, r#"
}
fn main() {}
```"#)]
            fn $name() {}
        )*};
    }
    examples! {
        all_of_it_compiles, "",
            "surface.add(\"a\", Text::new().text(\"x\").variant(TextVariant::Body))?.add(\"b\", Text::new().text(call::Email::new().value(path(\"/x\"))))?.add(\"c\", SummaryTable::new().title(\"x\").rows(rows).select(SummaryTableSelect::new()))?.add(\"d\", data::Table::new().title(\"x\").data(path(\"/app/x\")))";
        a_misspelled_component_does_not_compile, "compile_fail,E0433",
            "surface.add(\"a\", Txet::new().text(\"x\"))";
        a_misspelled_setting_does_not_compile, "compile_fail,E0599",
            "surface.add(\"a\", Text::new().txet(\"x\"))";
        a_misspelled_setting_of_the_table_of_forma_data_does_not_compile, "compile_fail,E0599",
            "surface.add(\"a\", data::Table::new().titel(\"x\").data(path(\"/app/x\")))";
        a_misspelled_choice_does_not_compile, "compile_fail,E0599",
            "surface.add(\"a\", Text::new().text(\"x\").variant(TextVariant::Bdoy))";
        a_function_that_the_catalog_does_not_have_does_not_compile, "compile_fail,E0433",
            "surface.add(\"a\", Text::new().text(call::Emial::new().value(path(\"/x\"))))";
        an_event_that_the_catalog_does_not_declare_for_the_action_does_not_compile, "compile_fail,E0277",
            "surface.add(\"a\", SummaryTable::new().title(\"x\").rows(rows).select(Event::new(\"select_rwo\")))";
        a_required_setting_that_was_forgotten_does_not_compile, "compile_fail,E0277",
            "surface.add(\"a\", Text::new().variant(TextVariant::Body))";
        a_required_argument_that_was_forgotten_does_not_compile, "compile_fail,E0277",
            "surface.add(\"a\", Text::new().text(call::Email::new()))";
        a_path_for_a_setting_that_takes_only_a_value_does_not_compile, "compile_fail,E0277",
            "surface.add(\"a\", Text::new().text(\"x\").variant(path(\"/x\")))";
        a_value_of_another_type_does_not_compile, "compile_fail,E0277",
            "surface.add(\"a\", Text::new().text(5))";
    }
}
