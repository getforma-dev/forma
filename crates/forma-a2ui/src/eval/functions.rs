//! Runs a function of a catalog: `packages/a2ui/src/engine/functions.ts`, and what the Basic Catalog's functions do as
//! `packages/a2ui/src/basic/functions.ts` has it.

use std::borrow::Cow;

use serde_json::{json, Map, Value};

use super::template::is_name;
use super::value::{double, is_longer, is_space, units, View};
use super::{
    is_binding, parse_template, pattern, Failure, Outcome, Part, Resolved, Run, Unresolved,
    LONG_TEXT,
};
use crate::catalog::Catalog;
use crate::check::holds_binding;
use crate::generated::check::{check, Kind};
use crate::generated::schema::{
    DYNAMIC_BOOLEAN, DYNAMIC_NUMBER, DYNAMIC_STRING, FUNCTION_CALL, SCHEMA,
};
use crate::regex::parse_pattern;
use crate::types::{ErrorCode, FunctionDefinitionAllowedCallers};

/// The functions of the Basic Catalog that are computed here. The answer of each depends on its arguments alone.
pub const COMPUTED: &[&str] = &[
    "required",
    "regex",
    "length",
    "numeric",
    "email",
    "formatString",
    "and",
    "or",
    "not",
];

/// The catalog whose functions these are.
const BASIC: &str = "https://a2ui.org/specification/v1_0/catalogs/basic/catalog.json";

/// Units of a pattern's work for one step.
const PATTERN_WORK: f64 = 128.0;
/// So many units of the value make its work count a quarter more for the drawing.
const LONG_VALUE: usize = 1_024;

/// Bytes of what a call is checked by for one value. To take up a name or an entry is as much work as to read a few.
const LONG_NAMES: usize = 128;
const AN_ENTRY: usize = 8;
/// An `@index` in the offset of another passes several nodes of the table, and in a call that fails nothing else counts
/// it. As much as leaves the cost of a short expression what it is in the page.
const AN_OFFSET: usize = 56;

/// What `email` says of a text that is no address. The page's own words, which an application may replace there.
pub(crate) const NO_ADDRESS: &str = "Please enter a valid email address (e.g. user@example.com).";

/// The arguments of a call, by name.
type Arguments<'a, 'n> = Vec<(&'n str, Resolved<'a>)>;

/// What an argument of a computed function takes, as it is written.
#[derive(Clone, Copy)]
enum Takes {
    Anything,
    /// A value of the generated table, or a binding.
    Dynamic(usize),
    /// A text, a list or a binding.
    TextOrList,
    /// Two booleans or more, each of which may be bound.
    Booleans,
    /// A text that is not bound.
    Text,
    Number,
    /// A whole number that is not negative.
    Count,
}

struct Signature {
    arguments: &'static [(&'static str, Takes)],
    /// How many of them are required.
    required: usize,
    /// `min`, `max` or both are.
    bounded: bool,
}

const fn one(takes: Takes) -> [(&'static str, Takes); 1] {
    [("value", takes)]
}

/// The arguments that the Basic Catalog's document gives a function.
fn signature(name: &str) -> Signature {
    const ANY: &[(&str, Takes)] = &one(Takes::Anything);
    const TEXT: &[(&str, Takes)] = &one(Takes::Dynamic(DYNAMIC_STRING));
    const TRUTH: &[(&str, Takes)] = &one(Takes::Dynamic(DYNAMIC_BOOLEAN));
    let (arguments, bounded): (&'static [(&str, Takes)], bool) = match name {
        "regex" => (
            &[
                ("value", Takes::Dynamic(DYNAMIC_STRING)),
                ("pattern", Takes::Text),
            ],
            false,
        ),
        "length" => (
            &[
                ("value", Takes::TextOrList),
                ("min", Takes::Count),
                ("max", Takes::Count),
            ],
            true,
        ),
        "numeric" => (
            &[
                ("value", Takes::Dynamic(DYNAMIC_NUMBER)),
                ("min", Takes::Number),
                ("max", Takes::Number),
            ],
            true,
        ),
        "and" | "or" => (&[("values", Takes::Booleans)], false),
        "not" => (TRUTH, false),
        "email" | "formatString" => (TEXT, false),
        _ => (ANY, false),
    };
    Signature {
        arguments,
        required: if name == "regex" { 2 } else { 1 },
        bounded,
    }
}

/// Whether the value conforms to the table. What the table does not know is passed over, as in the page.
fn conforms(at: usize, value: &Value) -> bool {
    let issues = check(SCHEMA, at, value);
    issues.iter().all(|issue| issue.kind == Kind::Unknown)
}

impl Takes {
    fn admits(self, value: &Value) -> bool {
        match self {
            Self::Anything => true,
            Self::Dynamic(at) => conforms(at, value),
            Self::TextOrList => value.is_array() || conforms(DYNAMIC_STRING, value),
            Self::Booleans => value.as_array().is_some_and(|values| {
                values.len() >= 2 && values.iter().all(|value| conforms(DYNAMIC_BOOLEAN, value))
            }),
            Self::Text => value.is_string(),
            Self::Number => value.is_number(),
            Self::Count => {
                let count = value.as_number().map(double);
                count.is_some_and(|count| count >= 0.0 && count.fract() == 0.0)
            }
        }
    }

    /// A resolved argument in the type that the function asks for.
    fn convert<'a>(self, value: Resolved<'a>, run: &Run<'a>) -> Outcome<Resolved<'a>> {
        match self {
            Self::Dynamic(DYNAMIC_BOOLEAN) => Ok(Resolved::Made(Value::from(value.view().truth()))),
            Self::Dynamic(DYNAMIC_STRING)
                if !value.view().is_absent() && value.view().as_str().is_none() =>
            {
                // Asked before a large object is made into a text.
                run.evaluation.budget.work_on(0)?;
                Ok(Resolved::Made(Value::from(value.view().text())))
            }
            _ => Ok(value),
        }
    }
}

/// A part of a template as a message would have it, as deep as the table of a call reads: only `@index` is looked into.
fn as_written(part: &Part) -> Value {
    match part {
        Part::Null => Value::Null,
        Part::Bool(value) => Value::from(*value),
        Part::Number(number) => Value::from(*number),
        Part::Text(text) => Value::from(text.as_str()),
        Part::Path(path) => json!({ "@path": path }),
        Part::Call(name, arguments) => {
            let arguments = arguments.iter().filter(|_| name == "@index");
            let arguments = arguments.map(|(name, value)| (name.clone(), as_written(value)));
            // `json!` would copy the arguments, and so each level all that is in it once more.
            let mut call = Map::new();
            call.insert("@call".to_owned(), Value::from(name.as_str()));
            call.insert("args".to_owned(), Value::Object(arguments.collect()));
            Value::Object(call)
        }
    }
}

/// How much there is to read before it is known whether a call may be made with its arguments, in bytes: their names, and
/// of what they take as it is written, the entries of a list and the names in the calls. A late call and one that fails
/// cost no more than that, so a row must not get it for nothing.
fn checked(call: &Value) -> usize {
    let args = call.get("args").and_then(Value::as_object);
    let values = args.into_iter().flat_map(Map::values);
    let inside = values.flat_map(|value| match value {
        Value::Array(entries) => entries.as_slice(),
        value => std::slice::from_ref(value),
    });
    names(call) + inside.map(|value| AN_ENTRY + names(value)).sum::<usize>()
}

/// The names of the arguments of a call. An offset of `@index` may be a call too, and is read with it.
fn names(call: &Value) -> usize {
    let Some(args) = call.get("args").and_then(Value::as_object) else {
        return 0;
    };
    let is_index = |call: &Value| call.get("@call").is_some_and(|name| name == "@index");
    let own = args.keys().map(|name| AN_ENTRY + name.len()).sum::<usize>();
    match args.get("offset").filter(|_| is_index(call)) {
        Some(offset) if is_index(offset) => own + AN_OFFSET + names(offset),
        Some(offset) => own + names(offset),
        None => own,
    }
}

fn failure(says: String) -> Unresolved {
    Failure::expression(says).into()
}

impl<'a> Run<'a> {
    /// A call of the message.
    pub(super) fn call(&mut self, call: &'a Value) -> Outcome<Resolved<'a>> {
        self.evaluation.budget.look_at(checked(call) / LONG_NAMES)?;
        let written = &call["@call"];
        let name = written.as_str().unwrap_or_default();
        if !conforms(FUNCTION_CALL, call) || !is_name(name) {
            return Err(failure(format!(
                "Function {written} is not called rightly."
            )));
        }
        let args = call.get("args").and_then(Value::as_object);
        if args.is_some_and(|args| is_binding(args) || !args.keys().all(|key| is_name(key))) {
            let says = format!("Function \"{name}\" must have an object of named arguments.");
            return Err(failure(says));
        }
        let named = call.get("catalogId").and_then(Value::as_str);
        let argument = |name: &str| args?.get(name).map(Cow::Borrowed);
        let (name, catalog) = self.admit(name, named, argument)?;
        self.own.enter()?;
        let arguments = args.map(|args| self.members(args)).transpose()?;
        let taken =
            name == "formatString" && args.is_some_and(|args| args.values().any(holds_binding));
        self.execute(name, catalog, arguments.unwrap_or_default(), taken)
    }

    /// A call inside a template, whose arguments have names that the parser let through.
    pub(super) fn call_part(
        &mut self,
        name: &str,
        arguments: &[(String, Part)],
    ) -> Outcome<Resolved<'a>> {
        if !is_name(name) {
            return Err(failure(format!(
                "Function \"{name}\" is not called rightly."
            )));
        }
        let argument = |name: &str| {
            let found = arguments.iter().find(|(known, _)| known == name);
            found.map(|(_, value)| Cow::Owned(as_written(value)))
        };
        let (name, catalog) = self.admit(name, None, argument)?;
        self.own.enter()?;
        self.evaluation.budget.look_at(arguments.len())?;
        let mut resolved = Vec::with_capacity(arguments.len());
        for (name, value) in arguments {
            resolved.push((name.as_str(), self.resolve_part(value)?));
        }
        let mut values = arguments.iter();
        let taken = values.any(|(_, value)| matches!(value, Part::Path(_) | Part::Call(..)));
        self.execute(name, catalog, resolved, taken)
    }

    /// Who may call, and with what: the rules of `callFunction` and `checkCall`. `argument` gives one as it is written.
    ///
    /// A function is late as soon as its catalog is found to have it, before its arguments are looked at.
    fn admit<'w>(
        &self,
        name: &str,
        named: Option<&str>,
        argument: impl Fn(&str) -> Option<Cow<'w, Value>>,
    ) -> Outcome<(&'static str, &'a Catalog)> {
        self.evaluation.budget.look_at(0)?;
        let catalog = named.or(self.template_catalog);
        let catalog = self.evaluation.catalogs.catalog(catalog).ok_or_else(|| {
            let says = match named {
                Some(id) => format!("Catalog not found: {id} (named by function \"{name}\")."),
                None => format!("Function \"{name}\" names no catalog, and its surface has no default catalogId."),
            };
            Failure::new(ErrorCode::CatalogError, says)
        })?;
        let Some(entry) = catalog.functions().get(name) else {
            let says = format!("Function \"{name}\" is not in catalog {}.", catalog.id());
            return Err(failure(says));
        };
        if entry.allowed_callers == FunctionDefinitionAllowedCallers::AgentOnly {
            let says =
                format!("Function \"{name}\" cannot be called by renderer: it is agentOnly.");
            return Err(failure(says));
        }
        if entry.requires_user_activation {
            let says = format!("Function \"{name}\" runs only while a person uses the page.");
            return Err(failure(says));
        }
        let computed = COMPUTED.iter().find(|computed| **computed == name);
        let Some(name) = computed.filter(|_| catalog.id() == BASIC) else {
            return Err(Unresolved::Late);
        };

        let Signature {
            arguments,
            required,
            bounded,
        } = signature(name);
        let mut is_bounded = !bounded;
        for (index, (name_of, takes)) in arguments.iter().enumerate() {
            let value = argument(name_of);
            let fits = match &value {
                Some(value) => takes.admits(value),
                None => index >= required,
            };
            if !fits {
                let says = format!("Function \"{name}\" has a wrong argument: {name_of}.");
                return Err(failure(says));
            }
            is_bounded |= index >= required && value.is_some();
        }
        if is_bounded {
            Ok((name, catalog))
        } else {
            Err(failure(format!(
                "Function \"{name}\" has neither min nor max."
            )))
        }
    }

    /// `taken` says that the arguments come from somewhere else, such as the data.
    fn execute(
        &mut self,
        name: &'static str,
        catalog: &'a Catalog,
        arguments: Arguments<'a, '_>,
        taken: bool,
    ) -> Outcome<Resolved<'a>> {
        let budget = self.evaluation.budget;
        let mut typed = Vec::with_capacity(arguments.len());
        for (name_of, value) in arguments {
            let mut takes = signature(name).arguments.iter();
            let takes = takes.find(|(known, _)| *known == name_of);
            let value = match takes {
                Some((_, takes)) => takes.convert(value, self)?,
                None => value,
            };
            if let Some(text) = value.view().as_str() {
                budget.work_on(0)?;
                budget.work_on(units(text))?;
            }
            typed.push((name_of, value));
        }
        let argument = |name: &str| {
            let found = typed.iter().rev().find(|(known, _)| *known == name);
            found.map_or(View::Nothing, |(_, value)| value.view())
        };
        let value = argument("value");
        let is_within = |number: f64| {
            let bound = |name: &str, none: f64| match argument(name) {
                View::Json(Value::Number(bound)) => double(bound),
                _ => none,
            };
            number >= bound("min", f64::NEG_INFINITY) && number <= bound("max", f64::INFINITY)
        };
        let result = match name {
            "required" => check_result(
                !value.is_absent() && value.as_str() != Some("") && value.length() != Some(0),
            ),
            "regex" => {
                let text = argument("pattern").as_str().unwrap_or_default();
                check_result(self.matches(text, value)?)
            }
            "length" => {
                let length = match value.length() {
                    Some(length) => length,
                    None => self.text_of(value)?.chars().count(),
                };
                #[allow(clippy::cast_precision_loss)] // no text has 2^53 characters
                check_result(is_within(length as f64))
            }
            "numeric" => check_result(is_within(value.number())),
            "email" => {
                if is_address(&self.text_of(value)?) {
                    check_result(true)
                } else {
                    json!({ "code": "INVALID_EMAIL", "message": NO_ADDRESS, "severity": "error", "valid": false })
                }
            }
            "and" | "or" => {
                let values = argument("values");
                let mut truths =
                    (0..values.length().unwrap_or(0)).map(|at| values.entry(at).truth());
                Value::from(if name == "and" {
                    truths.all(|truth| truth)
                } else {
                    truths.any(|truth| truth)
                })
            }
            "not" => Value::from(!value.truth()),
            _ => Value::from(self.format_string(&value.text(), catalog, taken)?),
        };
        self.own.leave();
        Ok(Resolved::Made(result))
    }

    /// The text of an argument that may be anything. A text was counted when it was handed over, and one made from an
    /// object is counted here.
    fn text_of<'r>(&self, value: View<'r>) -> Outcome<Cow<'r, str>> {
        let budget = self.evaluation.budget;
        if !value.is_object_type() {
            return Ok(value.text());
        }
        budget.work_on(0)?;
        let text = value.text();
        budget.work_on(units(&text))?;
        Ok(text)
    }

    fn matches(&mut self, text: &str, value: View<'_>) -> Outcome<bool> {
        let budget = self.evaluation.budget;
        let pattern = budget.pattern(text, || {
            #[allow(clippy::cast_precision_loss)] // 512 at the most
            let work = (units(text).min(512) * 16) as f64;
            self.own.step(work / PATTERN_WORK, 0.0, budget)?;
            parse_pattern(text).map_err(|refusal| {
                let says = format!(
                    "Function \"regex\" refuses its pattern: {}.",
                    refusal.word()
                );
                Failure::expression(says).into()
            })
        })?;
        let value = self.text_of(value)?;
        // A move goes over the whole value. The page counts it as one, whatever that takes.
        #[allow(clippy::cast_precision_loss)] // a longer value is not matched
        let longer = (units(&value) / LONG_VALUE) as f64 / 4.0;
        pattern::matches(&pattern, &value, |work| {
            self.own.step(work / PATTERN_WORK, longer, budget)
        })
    }

    fn format_string(
        &mut self,
        template: &str,
        catalog: &'a Catalog,
        taken: bool,
    ) -> Outcome<String> {
        self.own.read(units(template))?;
        let parts = parse_template(template)?;
        let around = self.template_catalog.replace(catalog.id());
        let resolved = self.resolve_parts(&parts);
        self.template_catalog = around;
        let resolved = resolved.map_err(|error| match error {
            // What is made from the data may be what a person typed.
            Unresolved::Failed(Failure { code, .. }) if taken => {
                Failure::new(code, "A part of a template failed.").into()
            }
            error => error,
        })?;
        let mut written = String::new();
        for part in &resolved {
            let text = self.text_of(part.view())?;
            // Without reading all of a text that is far too long.
            let room = self.own.room();
            let length = if is_longer(&text, room) {
                room + 1
            } else {
                units(&text)
            };
            self.evaluation.budget.look_at(length / LONG_TEXT)?;
            self.own.write(length)?;
            written.push_str(&text);
        }
        Ok(written)
    }

    fn resolve_parts(&mut self, parts: &[Part]) -> Outcome<Vec<Resolved<'a>>> {
        self.evaluation.budget.look_at(parts.len())?;
        parts.iter().map(|part| self.resolve_part(part)).collect()
    }
}

fn check_result(valid: bool) -> Value {
    json!({ "valid": valid })
}

/// `/^[^\s@]+@[^\s@]+\.[^\s@.]{2,}$/`, where the last two are units: one character past U+FFFF is enough.
fn is_address(text: &str) -> bool {
    let Some((name, host)) = text.split_once('@') else {
        return false;
    };
    let Some((domain, last)) = host.rsplit_once('.') else {
        return false;
    };
    !(name.is_empty() || domain.is_empty() || host.contains('@') || text.contains(is_space))
        && units(last) >= 2
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn an_address_has_a_name_a_host_and_two_units_after_the_last_dot() {
        for text in ["a@b.cd", "a.b@c.d.ef", "é@漢.字字", "a@b.😀", "a@.b.cd"] {
            assert!(is_address(text), "{text}");
        }
        for text in [
            "",
            "a",
            "a@b",
            "a@b.c",
            "@b.cd",
            "a@.cd",
            "a@b@c.de",
            "a @b.cd",
            "a@b.c\u{feff}d",
            "a@b.字",
        ] {
            assert!(!is_address(text), "{text}");
        }
        // Rust calls this one white space, and JavaScript does not.
        assert!(is_address("a\u{85}@b.cd"));
    }
}
