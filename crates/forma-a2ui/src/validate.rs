//! What a page holds of each surface, as far as it takes to judge the next message.
//!
//! This is not a second engine: no function runs and nothing is drawn. Its verdicts are those of the
//! browser's engine (`packages/a2ui/src/engine/`), and `spec/agent-ui/corpus/validation/` holds both to them.

use std::collections::{BTreeMap, HashSet};
use std::sync::Arc;

use serde_json::Value;

use crate::catalog::Catalog;
use crate::check::{judge, nested_calls, operation, Newer, Problem, Scope};
use crate::data_model::{Data, Refused};
use crate::evaluator::Reference;
use crate::pointer;
use crate::topology::{Fault, Placed, Tree};
#[cfg(all(feature = "conversation", feature = "agent"))]
use crate::topology::{Rows, Ways};
use crate::types::ErrorCode;
use crate::PROTOCOL_VERSION;

/// How many surfaces may be live at once: a page refuses one more.
pub(crate) const MAX_SURFACES: usize = 32;

/// What a [`Validator`] lets through. Everything else is refused with any settings.
///
/// The fields are the browser engine's, in snake case, and so are the first two presets. What that engine
/// lets through and then draws as a fallback, an unknown component or a cycle, has no field here: a server
/// has no reason to send it.
///
/// Start from a preset and set a field. The standard may get another rule.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
#[non_exhaustive]
#[allow(clippy::struct_excessive_bools)] // one for each rule, as the standard's own settings are
pub struct ValidationConfig {
    /// A child that has not arrived.
    pub allow_dangling_references: bool,
    /// A component that the root does not reach. As upstream has it, `allow_missing_root` lets it through too.
    pub allow_orphan_components: bool,
    /// Components without a root.
    pub allow_missing_root: bool,
    /// A message of a kind this version does not know. It is not recorded.
    pub allow_unknown_messages: bool,
    /// A property this version does not know, outside the components.
    pub allow_unknown_properties: bool,
}

impl ValidationConfig {
    /// What a Forma page takes: the tree may still be arriving, and a newer 1.x peer still works. For a
    /// server that passes on what another agent wrote.
    #[must_use]
    pub fn forma() -> Self {
        Self {
            allow_unknown_messages: true,
            allow_unknown_properties: true,
            ..Self::outgoing()
        }
    }

    /// The tree must be complete after every message.
    #[must_use]
    pub fn strict() -> Self {
        Self {
            allow_dangling_references: false,
            allow_orphan_components: false,
            allow_missing_root: false,
            allow_unknown_messages: false,
            allow_unknown_properties: false,
        }
    }

    /// For what a server writes itself: strict, but the tree may be incomplete while a run is open.
    /// [`Validator::complete`] judges it when the run closes.
    #[must_use]
    pub fn outgoing() -> Self {
        Self {
            allow_dangling_references: true,
            allow_orphan_components: true,
            allow_missing_root: true,
            ..Self::strict()
        }
    }
}

/// One surface, as the messages so far have made it.
#[derive(Debug, Clone)]
pub struct SurfaceState {
    catalog_id: Option<String>,
    sends_data_model: bool,
    tree: Tree,
    data: Data,
}

impl SurfaceState {
    /// The catalog it was created with, for components and calls that name none.
    #[must_use]
    pub fn catalog_id(&self) -> Option<&str> {
        self.catalog_id.as_deref()
    }

    /// Whether it was created with `sendDataModel`, so that a page returns its data.
    #[must_use]
    pub fn sends_data_model(&self) -> bool {
        self.sends_data_model
    }

    /// A component as it was sent last.
    #[must_use]
    pub fn component(&self, id: &str) -> Option<&Value> {
        self.tree.component(id).map(|placed| &placed.component)
    }

    /// The ids of the components that have arrived, in no particular order.
    pub fn component_ids(&self) -> impl Iterator<Item = &str> {
        self.tree.component_ids()
    }

    /// A copy of the data. The places a write skipped in a list are `null`.
    #[must_use]
    pub fn data(&self) -> Value {
        self.data.value()
    }

    /// A component as it was sent last, with its catalog.
    #[cfg(all(feature = "conversation", feature = "agent"))]
    pub(crate) fn placed(&self, id: &str) -> Option<(&Value, &Arc<Catalog>)> {
        let placed = self.tree.component(id)?;
        Some((&placed.component, placed.catalog()))
    }

    /// What a page draws of it: each component with its id and its catalog.
    pub(crate) fn drawn(&self) -> impl Iterator<Item = (String, &Value, &Arc<Catalog>)> {
        self.tree.drawn()
    }

    /// The members of the data in whose lists a component is drawn: see [`Tree::rows_of`].
    #[cfg(all(feature = "conversation", feature = "agent"))]
    pub(crate) fn rows_of(&self, id: &str, known: &mut Ways) -> Option<Rows> {
        self.tree.rows_of(id, known)
    }

    /// Whether it has a component that its root does not reach. A page does not draw it.
    #[cfg(feature = "agui")]
    pub(crate) fn leaves_out(&self) -> bool {
        self.tree.leaves_out()
    }

    fn store(
        &mut self,
        components: Vec<(String, Placed)>,
        config: &ValidationConfig,
    ) -> Result<(), Fault> {
        self.tree.accept(components, &self.data, config)
    }

    fn write(&mut self, body: &Value) -> Result<(), Fault> {
        let path = data_path(body);
        let value = body.get("value");
        let refused = |code, says| Fault {
            code,
            component_id: None,
            path: path.to_owned(),
            says,
        };
        let segments = pointer::parse(path)
            .map_err(|error| refused(ErrorCode::DataError, format!("{path} {error}")))?;
        let longest = self.tree.check_rows(&segments, value, &self.data)?;
        let written = self.data.set(&segments, value);
        written.map_err(|error| match error {
            Refused::TooDeep => refused(
                ErrorCode::RecursionLimitExceeded,
                format!("Global recursion limit exceeded: the data at {path:?} nests too deep."),
            ),
            Refused::Path(says) => refused(
                ErrorCode::DataError,
                format!("Cannot set path {path:?}: it {says}."),
            ),
        })?;
        self.tree.data_written(longest);
        Ok(())
    }
}

/// Holds the surfaces of one page and checks every message for it before it is sent.
///
/// A clone is a point to come back to: keep one before a run whose messages stand or fall together.
#[derive(Debug, Clone)]
pub struct Validator {
    catalogs: Vec<Arc<Catalog>>,
    config: ValidationConfig,
    surfaces: BTreeMap<String, SurfaceState>,
}

impl Validator {
    /// The catalogs are those the page has. Of two with one id the first counts.
    #[must_use]
    pub fn new(catalogs: Vec<Arc<Catalog>>, config: ValidationConfig) -> Self {
        Self {
            catalogs,
            config,
            surfaces: BTreeMap::new(),
        }
    }

    /// Whether the page has the catalog of this id.
    #[cfg(feature = "agent")]
    pub(crate) fn has_catalog(&self, id: &str) -> bool {
        self.catalogs.iter().any(|catalog| catalog.id() == id)
    }

    /// A surface that is there: created, and not deleted.
    #[must_use]
    pub fn surface(&self, id: &str) -> Option<&SurfaceState> {
        self.surfaces.get(id)
    }

    /// The ids of the surfaces that are there, sorted.
    pub fn surface_ids(&self) -> impl Iterator<Item = &str> {
        self.surfaces.keys().map(String::as_str)
    }

    /// Checks a message against the surface it joins, and records it.
    ///
    /// The two messages about function calls are held to the protocol only, and change nothing.
    ///
    /// # Errors
    ///
    /// Why a page would refuse the message. Then nothing has changed. The message, its components and its
    /// calls give every problem they have, up to 100. If they have none, the tree or the data gives the
    /// first of its own. [`refusal_of`](crate::refusal_of) makes one report of a list.
    pub fn check(&mut self, message: &Value) -> Result<(), Vec<Problem>> {
        let (kind, body) = operation(message).unwrap_or(("", &Value::Null));
        let id = body.get("surfaceId").and_then(Value::as_str);
        let id = id.unwrap_or_default();
        let known = self.surfaces.get(id);
        let creates = kind == "createSurface";
        let scope = known.map(|surface| Scope::new(&self.catalogs, surface.catalog_id()));
        let scope = if creates {
            Some(Scope::new(&self.catalogs, None).inside(kind, body))
        } else {
            scope
        };
        let newer = Newer {
            messages: self.config.allow_unknown_messages,
            properties: self.config.allow_unknown_properties,
        };
        let judged = judge(message, scope, newer);
        if !judged.problems.is_empty() {
            return Err(as_the_page_says(judged.problems, message, kind, body));
        }

        let fail = |fault: Fault| vec![problem(id, fault)];
        let integrity = |path: &str, says: String| {
            fail(Fault {
                code: ErrorCode::IntegrityError,
                component_id: None,
                path: path.to_owned(),
                says,
            })
        };
        let components = || match scope {
            Some(scope) => placed(body, judged.references, &scope).map_err(fail),
            None => Ok(Vec::new()),
        };
        match kind {
            "createSurface" => {
                if known.is_some() {
                    return Err(integrity("", format!("Surface already exists: {id}.")));
                }
                if self.surfaces.len() >= MAX_SURFACES {
                    let says = format!(
                        "Surface {id} is one too many: {MAX_SURFACES} may be live at once."
                    );
                    return Err(integrity("", says));
                }
                let data = body.get("dataModel");
                let catalog_id = body.get("catalogId").and_then(Value::as_str);
                let mut surface = SurfaceState {
                    catalog_id: catalog_id.map(str::to_owned),
                    sends_data_model: body.get("sendDataModel") == Some(&Value::Bool(true)),
                    tree: Tree::new(data),
                    data: Data::new(data),
                };
                if body.get("components").is_some() {
                    surface.store(components()?, &self.config).map_err(fail)?;
                }
                self.surfaces.insert(id.to_owned(), surface);
            }
            "updateComponents" | "updateDataModel" => {
                let components = components()?;
                let Some(surface) = self.surfaces.get_mut(id) else {
                    let says = format!("Surface not found for message: {id}.");
                    return Err(integrity("", says));
                };
                let done = if kind == "updateDataModel" {
                    surface.write(body)
                } else {
                    surface.store(components, &self.config)
                };
                done.map_err(fail)?;
            }
            "deleteSurface" => {
                self.surfaces.remove(id);
            }
            _ => {}
        }
        Ok(())
    }

    /// The end of a run on one surface: everything it names must have arrived.
    ///
    /// A component that a later message left behind is no problem, because no message can delete one. A
    /// surface that is not there has nothing open.
    ///
    /// # Errors
    ///
    /// `INTEGRITY_ERROR` for a missing root, for each component that names a child that did not arrive, and
    /// for each component sent since the last call that the root does not reach. The surface stays as it is,
    /// and no message holds the mistake, so `path` is empty.
    pub fn complete(&mut self, surface_id: &str) -> Result<(), Vec<Problem>> {
        let surface = self.surfaces.get_mut(surface_id);
        let open = surface.map(|surface| surface.tree.unresolved());
        let open = open.unwrap_or_default().into_iter();
        let problems: Vec<Problem> = open.map(|fault| problem(surface_id, fault)).collect();
        if problems.is_empty() {
            Ok(())
        } else {
            Err(problems)
        }
    }
}

fn problem(surface_id: &str, fault: Fault) -> Problem {
    Problem {
        code: fault.code,
        surface_id: surface_id.to_owned(),
        component_id: fault.component_id,
        path: fault.path,
        message: fault.says,
    }
}

/// The components of a message that passed its check, each with its catalog. No id may come twice.
fn placed(
    body: &Value,
    references: Vec<(usize, Vec<Reference>)>,
    scope: &Scope<'_>,
) -> Result<Vec<(String, Placed)>, Fault> {
    let components = body.get("components").and_then(Value::as_array);
    let components = components.map(Vec::as_slice).unwrap_or_default();
    let mut seen = HashSet::new();
    let mut all = Vec::with_capacity(components.len());
    for (index, references) in references {
        let Some(component) = components.get(index) else {
            continue;
        };
        let id = component.get("id").and_then(Value::as_str);
        let (Some(id), Some(catalog)) = (id, scope.catalog_of(component)) else {
            continue;
        };
        if !seen.insert(id) {
            return Err(Fault {
                code: ErrorCode::IntegrityError,
                component_id: Some(id.to_owned()),
                path: format!("/components/{index}/id"),
                says: format!("Duplicate component ID: '{id}'."),
            });
        }
        let mut calls = nested_calls(component).into_iter();
        let index_call = calls.find(|(_, call)| call["@call"] == "@index");
        let placed = Placed::new(
            component.clone(),
            Arc::clone(catalog),
            references,
            index_call.map(|(path, _)| path),
        );
        all.push((id.to_owned(), placed));
    }
    Ok(all)
}

/// Where an `updateDataModel` writes. Without a path it is the root.
fn data_path(body: &Value) -> &str {
    body.get("path").and_then(Value::as_str).unwrap_or("/")
}

/// The paths of a stateless check, where the page's engine gives another place for the same problem.
fn as_the_page_says(
    problems: Vec<Problem>,
    message: &Value,
    kind: &str,
    body: &Value,
) -> Vec<Problem> {
    // Of a message in another version, or with no one operation, nothing else can be said. A `version` in the
    // body has the same path, and is one unknown property among others.
    let whole = |path: &str| problems.iter().position(|problem| problem.path == path);
    let this_version = message.get("version").and_then(Value::as_str) == Some(PROTOCOL_VERSION);
    let version = whole("/version").filter(|_| !this_version);
    if let Some(index) = version.or_else(|| whole("")) {
        return problems.into_iter().skip(index).take(1).collect();
    }
    let page_path = |problem: &Problem| match (&problem.code, kind) {
        // What names the catalog is the place, not the name.
        (ErrorCode::CatalogNotFound, _) => {
            let (place, name) = problem.path.rsplit_once('/')?;
            let inside = !place.is_empty() && ["@catalogId", "catalogId"].contains(&name);
            inside.then(|| place.to_owned())
        }
        // A fault of the data has a path in the data.
        (ErrorCode::DataError, "updateDataModel") => Some(data_path(body).to_owned()),
        (ErrorCode::DataError, "createSurface") if problem.path.starts_with("/dataModel") => {
            Some("/".to_owned())
        }
        _ => None,
    };
    let renamed = problems.into_iter().map(|problem| Problem {
        path: page_path(&problem).unwrap_or_else(|| problem.path.clone()),
        ..problem
    });
    renamed.collect()
}
