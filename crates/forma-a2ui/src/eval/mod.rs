//! What a value of a component stands for, worked out on the server: a literal, a place in the data, or a call. With
//! the feature `eval`.
//!
//! The answers are those of a page (`packages/a2ui/src/engine/`), so that it can take over HTML that was written from
//! them. `spec/agent-ui/corpus/expressions/` holds both to one another.
//!
//! Only the functions in [`COMPUTED`] run here. The others ask the browser for its language data or are JavaScript of an
//! application. A binding that reaches one of them is late: it is `null` here, and the page works it out when it has
//! taken over. `openUrl` needs a person's gesture and never runs.
//!
//! ```
//! use std::sync::Arc;
//!
//! use forma_a2ui::eval::{resolve_dynamic, Budget, Evaluation};
//! use forma_a2ui::{Catalog, Scope};
//! use serde_json::{json, Value};
//!
//! # let document = include_str!(concat!(env!("CARGO_MANIFEST_DIR"), "/../../spec/vendor/a2ui/upstream/catalogs/basic/v1/catalog.json"));
//! let document: Value = serde_json::from_str(document)?;
//! let catalogs = [Arc::new(Catalog::from_json(&document)?)];
//! let data = json!({ "user": { "name": "Ada" } });
//! let budget = Budget::new();
//! let evaluation = Evaluation {
//!     data: &data,
//!     catalogs: Scope::new(&catalogs, Some(catalogs[0].id())),
//!     path: "/",
//!     index: None,
//!     budget: &budget,
//! };
//!
//! let greeting = json!({ "@call": "formatString", "args": { "value": "Hello, ${/user/name}!" } });
//! assert_eq!(resolve_dynamic(&greeting, &evaluation).to_json(), "Hello, Ada!");
//! # Ok::<(), Box<dyn std::error::Error>>(())
//! ```

mod budget;
mod checks;
mod functions;
mod pattern;
mod template;
mod value;
mod view;

pub use budget::Budget;
pub use checks::{evaluate_checks, CheckResult, CheckResults, UNCHECKED};
pub use functions::COMPUTED;
#[cfg(feature = "ssr")]
pub(crate) use functions::NO_ADDRESS;
#[doc(hidden)]
pub use template::{parse_template, Part};
pub(crate) use value::is_longer;
#[cfg(feature = "ssr")]
pub(crate) use value::is_space;
pub(crate) use value::units;
pub use value::Resolved;
#[cfg(feature = "ssr")]
pub(crate) use view::fit_with_children;
pub use view::{derive, fit, Field, Kind};

use std::fmt;

use serde_json::{Map, Value};

use crate::check::Scope;
use crate::data_model::index;
use crate::pointer;
use crate::types::ErrorCode;
use budget::Own;
use value::{in_order, json_number, View, NULL};

// The caps of one binding: `packages/a2ui/src/engine/limits.ts`.
const MAX_NESTING: usize = 100;
const MAX_TEMPLATE: usize = 10_000;
const MAX_PARTS: usize = 1_000;
const MAX_OUTPUT: usize = 100_000;
/// Units of a data path. A row repeats all of it.
const MAX_PATH: usize = 1_024;
// What takes a server longer than a page counts as more values here: one for so many bytes of a path, and for so many
// characters that a template writes. `functions.rs` has two more.
const LONG_PATH: usize = 128;
const LONG_TEXT: usize = 1_000;

/// Where a value is worked out.
#[derive(Debug, Clone, Copy)]
pub struct Evaluation<'a> {
    /// The data of the surface: [`SurfaceState::data`](crate::SurfaceState::data), made once for a drawing.
    pub data: &'a Value,
    /// The catalogs, and the one of the surface.
    pub catalogs: Scope<'a>,
    /// What a relative path continues: `/`, or in a template the path of the row.
    pub path: &'a str,
    /// The number of the row, inside a template.
    pub index: Option<usize>,
    /// What the drawing may still spend. All evaluations of one drawing share it.
    pub budget: &'a Budget,
}

/// Why a binding stands for nothing.
#[derive(Debug, Clone, PartialEq, Eq)]
#[non_exhaustive]
pub enum Unresolved {
    /// It reaches a function that only the page computes.
    Late,
    /// It fails here as it fails in the page.
    Failed(Failure),
    /// The budget of the drawing is spent, so nothing more of the surface is worked out.
    Spent,
}

/// A failure, with the code of the report that a page makes of it.
#[derive(Debug, Clone, PartialEq, Eq)]
#[non_exhaustive]
pub struct Failure {
    /// The standard's code.
    pub code: ErrorCode,
    /// One sentence. It may name a function, a catalog or a path, and never a value from the data.
    pub message: String,
}

impl Failure {
    fn new(code: ErrorCode, message: impl Into<String>) -> Self {
        let message = message.into();
        Self { code, message }
    }

    fn expression(message: impl Into<String>) -> Self {
        Self::new(ErrorCode::ExpressionError, message)
    }

    fn limit(message: impl Into<String>) -> Self {
        Self::new(ErrorCode::RecursionLimitExceeded, message)
    }
}

impl fmt::Display for Failure {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        formatter.write_str(&self.message)
    }
}

impl std::error::Error for Failure {}

impl From<Failure> for Unresolved {
    fn from(failure: Failure) -> Self {
        Self::Failed(failure)
    }
}

impl fmt::Display for Unresolved {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::Late => formatter.write_str("It reaches a function that only the page computes."),
            Self::Failed(failure) => failure.fmt(formatter),
            Self::Spent => formatter.write_str("The budget of the drawing is spent."),
        }
    }
}

impl std::error::Error for Unresolved {}

type Outcome<T> = Result<T, Unresolved>;

/// What a setting of a component stands for.
///
/// - `{"@path": p}` is the data at `p`, which continues the scope unless it starts with `/`.
/// - `{"@call": name}` is what the function returns.
/// - Any other object, and any list, is resolved member by member. A key that starts with `@@` loses one `@`.
/// - Everything else is itself.
///
/// A binding that fails or is late is `null`, and the others go on: a call and its arguments are one binding. After the
/// [`Budget`] is spent everything is `null`, and the drawing must not be used.
#[must_use]
pub fn resolve_dynamic<'a>(value: &'a Value, evaluation: &Evaluation<'a>) -> Resolved<'a> {
    let budget = evaluation.budget;
    let resolved = match value {
        Value::Array(items) => budget.look_at(items.len()).map(|()| {
            let items = items.iter().map(|item| resolve_dynamic(item, evaluation));
            Resolved::List(items.collect())
        }),
        Value::Object(members) if !is_binding(members) => budget.look_at(members.len()).map(|()| {
            let members = in_order(members)
                .into_iter()
                .map(|(name, member)| (unescaped(name), resolve_dynamic(member, evaluation)));
            Resolved::Object(members.collect())
        }),
        Value::Object(_) => try_resolve_dynamic(value, evaluation).and_then(|result| {
            // A list may hold thousands of calls, and each may write up to its own cap.
            if let Resolved::Made(Value::String(text)) = &result {
                budget.hand_on(units(text))?;
            }
            Ok(result)
        }),
        _ => Ok(Resolved::Json(value)),
    };
    resolved.unwrap_or(Resolved::Json(NULL))
}

/// As [`resolve_dynamic`], with one budget for the whole value, and it ends at the first binding that fails or is late.
///
/// # Errors
///
/// Why that binding stands for nothing.
pub fn try_resolve_dynamic<'a>(
    value: &'a Value,
    evaluation: &Evaluation<'a>,
) -> Result<Resolved<'a>, Unresolved> {
    let mut run = Run {
        evaluation: *evaluation,
        own: Own::new(),
        template_catalog: None,
    };
    run.resolve(value)
}

/// One binding on its way: everything inside it shares its caps.
struct Run<'a> {
    evaluation: Evaluation<'a>,
    own: Own,
    /// Only while a `${...}` template is resolved: the catalog that its calls run in.
    template_catalog: Option<&'a str>,
}

/// Whether an object stands for something else, whatever else is in it.
fn is_binding(members: &Map<String, Value>) -> bool {
    members.contains_key("@path") || members.contains_key("@call")
}

fn unescaped(name: &str) -> &str {
    if name.starts_with("@@") {
        &name[1..]
    } else {
        name
    }
}

impl<'a> Run<'a> {
    fn resolve(&mut self, value: &'a Value) -> Outcome<Resolved<'a>> {
        match value {
            Value::Array(items) => {
                self.evaluation.budget.look_at(items.len())?;
                let items = items.iter().map(|item| self.resolve(item));
                Ok(Resolved::List(items.collect::<Outcome<_>>()?))
            }
            Value::Object(members) if is_binding(members) => {
                self.evaluation.budget.look_at(1)?;
                match (members.get("@path"), members.get("@call")) {
                    (Some(Value::String(path)), _) => self.read(path),
                    (Some(_), _) => {
                        let says = "The @path of a data binding must be a string.";
                        Err(Failure::expression(says).into())
                    }
                    (None, Some(Value::String(name))) if name == "@index" => {
                        let row = self.row()?;
                        let offset = members.get("args").and_then(|args| args.get("offset"));
                        let offset = offset.map(|offset| self.resolve(offset)).transpose()?;
                        row_number(row, offset)
                    }
                    (None, _) => self.call(value),
                }
            }
            Value::Object(members) => Ok(Resolved::Object(self.members(members)?)),
            _ => Ok(Resolved::Json(value)),
        }
    }

    fn members(
        &mut self,
        members: &'a Map<String, Value>,
    ) -> Outcome<Vec<(&'a str, Resolved<'a>)>> {
        self.evaluation.budget.look_at(members.len())?;
        let members = in_order(members).into_iter();
        members
            .map(|(name, member)| Ok((unescaped(name), self.resolve(member)?)))
            .collect()
    }

    fn resolve_part(&mut self, part: &Part) -> Outcome<Resolved<'a>> {
        Ok(Resolved::Made(match part {
            Part::Null => Value::Null,
            Part::Bool(value) => Value::from(*value),
            Part::Number(number) => json_number(*number),
            Part::Text(text) => Value::from(text.as_str()),
            Part::Path(path) => {
                self.evaluation.budget.look_at(1)?;
                return self.read(path);
            }
            Part::Call(name, arguments) => {
                self.evaluation.budget.look_at(1)?;
                if name == "@index" {
                    let row = self.row()?;
                    let offset = arguments.iter().find(|(name, _)| name == "offset");
                    let offset = offset.map(|(_, offset)| self.resolve_part(offset));
                    return row_number(row, offset.transpose()?);
                }
                return self.call_part(name, arguments);
            }
        }))
    }

    /// The data at the path of a binding, which stays where it is.
    fn read(&self, path: &str) -> Outcome<Resolved<'a>> {
        let refused = |says: String| Failure::new(ErrorCode::DataError, says);
        let long = || {
            refused(format!(
                "A data path of more than {MAX_PATH} characters is not read."
            ))
        };
        if is_longer(path, MAX_PATH) {
            return Err(long().into());
        }
        // Nothing can be there. The page asks this before it takes the path apart, so a wrong one is no failure.
        let parts = path.split('/').filter(|part| !part.is_empty());
        if parts.count() > crate::check::MAX_DEPTH {
            return Ok(Resolved::Nothing);
        }
        let around = if path.starts_with('/') {
            ""
        } else {
            self.evaluation.path
        };
        let own = if path == "." { "" } else { path };
        // The page counts a long path among its subscriptions. Here it is work.
        self.evaluation
            .budget
            .look_at((around.len() + own.len()) / LONG_PATH)?;
        let wrong = |path: &str, error| refused(format!("The path {path:?} {error}."));
        let around_it = pointer::names(around).map_err(|error| wrong(around, error))?;
        let names = around_it.chain(pointer::names(own).map_err(|error| wrong(own, error))?);
        let mut length = 0;
        let mut parts = 0;
        let mut found = Some(self.evaluation.data);
        for name in names {
            let name = name.map_err(|error| wrong(own, error))?;
            parts += 1;
            length += 1 + units(&name) + name.matches(['~', '/']).count();
            found = match found {
                Some(Value::Array(items)) => index(&name).and_then(|index| items.get(index)),
                Some(Value::Object(members)) => members.get(name.as_ref()),
                _ => None,
            };
        }
        if length > MAX_PATH {
            return Err(long().into());
        }
        self.evaluation.budget.listen(parts, length);
        Ok(found.map_or(Resolved::Nothing, Resolved::Json))
    }

    /// The number of the row around the value.
    fn row(&self) -> Outcome<usize> {
        self.evaluation.index.ok_or_else(|| {
            let says = "@index function can only be evaluated inside a collection template iteration scope.";
            Failure::expression(says).into()
        })
    }
}

/// `@index`, the one system function: the number of the row, plus an offset.
fn row_number<'a>(row: usize, offset: Option<Resolved<'_>>) -> Outcome<Resolved<'a>> {
    let offset = match offset.as_ref().map(Resolved::view) {
        None => 0.0,
        Some(View::Json(Value::Number(number))) => value::double(number),
        Some(_) => {
            return Err(Failure::expression("The offset of @index must be a number.").into())
        }
    };
    #[allow(clippy::cast_precision_loss)] // a list has 10,001 entries at the most
    Ok(Resolved::Made(json_number(row as f64 + offset)))
}
