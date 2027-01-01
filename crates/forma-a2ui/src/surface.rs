//! A surface as a server describes it, checked while it is built.

use std::sync::Arc;

use serde::Deserialize;
use serde_json::{json, Value};

use crate::catalog::Catalog;
use crate::check::{operation, Problem};
use crate::pointer;
use crate::regex::refused_in;
use crate::typed::Component;
use crate::types::{AgentToRendererMessage, ErrorCode};
use crate::validate::{SurfaceState, ValidationConfig, Validator};
use crate::PROTOCOL_VERSION;

/// The largest event that a page reads, in bytes with its `data: `: `maxLineBytes` of `@getforma/ag-ui`.
#[cfg(any(feature = "agent", feature = "agui"))]
pub(crate) const MAX_EVENT: usize = 1_048_576;

/// One surface as it should look: its components, their actions, and its data.
///
/// It describes a whole screen. For the next screen build the next surface, and let
/// [`diff`](crate::diff) find what to send.
///
/// Each step is checked as it is taken, so a mistake is found at the line that makes it. What only the
/// whole surface can show, such as a child that never came, [`paint`](Self::paint) reports.
///
/// ```
/// # use std::sync::Arc;
/// # use forma_a2ui::{Catalog, Problem, Surface};
/// # use serde_json::json;
/// # let text = json!({ "type": "object", "properties": { "text": { "$ref": "common_types.json#/$defs/DynamicString" } } });
/// # let button = json!({ "type": "object", "properties": {
/// #     "child": { "$ref": "common_types.json#/$defs/Child" }, "action": { "$ref": "common_types.json#/$defs/Action" } } });
/// # let catalog = Catalog::from_json(&json!({
/// #     "protocolVersion": "1.0", "catalogId": "own", "components": { "Text": text, "Button": button } })).unwrap();
/// # let catalogs = [Arc::new(catalog)];
/// let mut surface = Surface::new("orders", &catalogs)?;
/// surface
///     .component("root", "Button", json!({
///         "child": "label",
///         "action": { "event": { "name": "send_order", "context": { "order": 7, "note": { "@path": "/note" } } } }
///     }))?
///     .component("label", "Text", json!({ "text": { "@path": "/total" } }))?
///     .data("/total", json!("3 orders"))?;
/// let message = surface.paint()?;
/// # assert_eq!(json!(message)["createSurface"]["dataModel"], json!({ "total": "3 orders" }));
/// # Ok::<(), Vec<Problem>>(())
/// ```
#[derive(Debug, Clone)]
pub struct Surface {
    id: String,
    catalogs: Vec<Arc<Catalog>>,
    send_data_model: bool,
    /// The ids of the components, in the order they were given.
    components: Vec<String>,
    /// It was made of messages. One of them may have left a component behind that the root does not reach any more,
    /// and no message can delete one.
    is_of_messages: bool,
    /// A page with this one surface.
    page: Validator,
}

impl Surface {
    /// An empty surface. The catalogs are those the page has, and the first is the surface's own: a
    /// component of another one names it with `@catalogId`.
    ///
    /// # Errors
    ///
    /// Why a page would refuse the id.
    pub fn new(id: &str, catalogs: &[Arc<Catalog>]) -> Result<Self, Vec<Problem>> {
        let mut surface = Self {
            id: id.to_owned(),
            catalogs: catalogs.to_vec(),
            send_data_model: false,
            components: Vec::new(),
            is_of_messages: false,
            page: Validator::new(catalogs.to_vec(), ValidationConfig::outgoing()),
        };
        let empty = surface.creation();
        surface.page.check(&message("createSurface", empty))?;
        Ok(surface)
    }

    /// The surface that these messages make on a page that has none: one `createSurface`, then `updateComponents`
    /// and `updateDataModel` for it, as a model writes them. The catalog that the `createSurface` names becomes the
    /// surface's own.
    ///
    /// Whether the page returns the data is not for the messages to say: call
    /// [`send_data_model`](Self::send_data_model) on the surface.
    ///
    /// # Errors
    ///
    /// Why a page would refuse a message: each is checked whole before it is read. Also when the messages create
    /// more than one surface, delete one, or bring a component a second time: a surface here is one screen, and not
    /// the way to it. And when a `createSurface` holds `sendDataModel`, which only the application's own code may
    /// decide, or `metadata`, which a surface here cannot keep.
    pub fn from_messages(
        messages: &[Value],
        catalogs: &[Arc<Catalog>],
    ) -> Result<Self, Vec<Problem>> {
        let refused = |path: &str, says: &str| {
            vec![Problem {
                code: ErrorCode::ValidationFailed,
                surface_id: String::new(),
                component_id: None,
                path: path.to_owned(),
                message: says.to_owned(),
            }]
        };
        let mut page = Validator::new(catalogs.to_vec(), ValidationConfig::outgoing());
        let mut made: Option<Self> = None;
        for message in messages {
            // After this an update is for the one surface that is there.
            page.check(message)?;
            match (operation(message), &mut made) {
                (Some(("createSurface", body)), None) => {
                    if body.get("sendDataModel").is_some() {
                        let says = "\"sendDataModel\" is the application's to decide: call send_data_model on the surface.";
                        return Err(refused("/sendDataModel", says));
                    }
                    if body.get("metadata").is_some() {
                        let says = "A surface that is made of messages cannot keep \"metadata\".";
                        return Err(refused("/metadata", says));
                    }
                    let id = body.get("surfaceId").and_then(Value::as_str);
                    // The surface's own catalog comes first.
                    let named = body.get("catalogId").and_then(Value::as_str);
                    let mut ordered = catalogs.to_vec();
                    ordered.sort_by_key(|catalog| Some(catalog.id()) != named);
                    let mut surface = Self::new(id.unwrap_or_default(), &ordered)?;
                    surface.is_of_messages = true;
                    surface.components_of(body)?;
                    if let Some(data) = body.get("dataModel") {
                        surface.data("/", data.clone())?;
                    }
                    made = Some(surface);
                }
                (Some(("updateComponents", body)), Some(surface)) => surface.components_of(body)?,
                (Some(("updateDataModel", body)), Some(surface)) => {
                    let path = body.get("path").and_then(Value::as_str).unwrap_or("/");
                    let value = body.get("value").cloned().unwrap_or(Value::Null);
                    surface.data(path, value)?;
                }
                _ => {
                    let says = "Only one createSurface, and updateComponents and updateDataModel for its surface, make a surface here.";
                    return Err(refused("", says));
                }
            }
        }
        let mut made = made.ok_or_else(|| refused("", "There is no createSurface."))?;
        made.excuse_left_behind();
        Ok(made)
    }

    /// What the root does not reach now was left behind by an update. So it is no fault of the next change, which
    /// [`diff`](crate::diff) would then not find.
    fn excuse_left_behind(&mut self) {
        // What did not come is still missing when this is asked again.
        let _ = self.page.complete(&self.id);
    }

    /// Adds the components of the body of a message.
    fn components_of(&mut self, body: &Value) -> Result<(), Vec<Problem>> {
        let components = body.get("components").and_then(Value::as_array);
        for component in components.into_iter().flatten() {
            let mut settings = component.as_object().cloned().unwrap_or_default();
            let text =
                |value: Option<Value>| value.as_ref().and_then(Value::as_str).map(str::to_owned);
            let id = text(settings.remove("id")).unwrap_or_default();
            let name = text(settings.remove("component")).unwrap_or_default();
            self.component(&id, &name, Value::Object(settings))?;
        }
        Ok(())
    }

    /// Asks the page to return the data of this surface with every request, what a person typed included.
    ///
    /// Only the application's own code should decide that, never what a model wrote.
    pub fn send_data_model(&mut self) -> &mut Self {
        self.send_data_model = true;
        self
    }

    /// Adds a component: its id, its name in the catalog, and its settings as the standard writes them.
    ///
    /// # Errors
    ///
    /// Why a page would refuse it, with paths from the message that would bring it alone. An id that is
    /// there already is refused too, and so are settings with an `id` or a `component` of their own.
    /// So is a pattern of `regex` that [`check_pattern`](crate::check_pattern) refuses: a page takes the
    /// component, and then nothing that a person enters passes the rule. Then nothing has changed.
    pub fn component(
        &mut self,
        id: &str,
        component: &str,
        settings: Value,
    ) -> Result<&mut Self, Vec<Problem>> {
        let refused = |code, path: &str, says: &str| {
            vec![Problem {
                code,
                surface_id: self.id.clone(),
                component_id: Some(id.to_owned()),
                path: format!("/components/0{path}"),
                message: format!("Component '{id}' {says}."),
            }]
        };
        let Value::Object(mut whole) = settings else {
            let says = "has settings that are not an object";
            return Err(refused(ErrorCode::ValidationFailed, "", says));
        };
        for (name, value) in [("id", id), ("component", component)] {
            if whole.insert(name.to_owned(), json!(value)).is_some() {
                let says = format!("has a second {name:?} in its settings");
                let path = format!("/{name}");
                return Err(refused(ErrorCode::ValidationFailed, &path, &says));
            }
        }
        if self.state().is_some_and(|it| it.component(id).is_some()) {
            return Err(refused(ErrorCode::IntegrityError, "/id", "is there twice"));
        }
        let whole = Value::Object(whole);
        let patterns = refused_in(&whole).into_iter().flat_map(|(path, refusal)| {
            let says = format!("has a pattern that a page refuses. {refusal}");
            refused(ErrorCode::ExpressionError, &path, &says)
        });
        let patterns: Vec<_> = patterns.collect();
        if !patterns.is_empty() {
            return Err(patterns);
        }
        let body = json!({ "surfaceId": self.id, "components": [whole] });
        self.page.check(&message("updateComponents", body))?;
        self.components.push(id.to_owned());
        Ok(self)
    }

    /// Adds a component from a builder that was generated from its catalog, with `forma_a2ui::build`.
    ///
    /// It is written as [`component`](Self::component) takes it, and goes there. A component of another
    /// catalog than the surface's own names it.
    ///
    /// # Errors
    ///
    /// As [`component`](Self::component). The types hold the names. What they cannot hold, such as a range, a
    /// format or an id that is there twice, is found here.
    pub fn add<C: Component>(&mut self, id: &str, component: C) -> Result<&mut Self, Vec<Problem>> {
        let settings = component.settings().on(C::CATALOG_ID, self.catalog_id());
        self.component(id, C::NAME, settings)
    }

    /// Writes data, by the rules of the standard's `updateDataModel`: `path` is a JSON Pointer, `/` is all of
    /// it, what is missing on the way is made, and `null` deletes.
    ///
    /// # Errors
    ///
    /// Why a page would refuse it. Then nothing has changed.
    pub fn data(&mut self, path: &str, value: Value) -> Result<&mut Self, Vec<Problem>> {
        let root = pointer::parse(path).is_ok_and(|segments| segments.is_empty());
        if root && !value.is_object() && !value.is_null() {
            return Err(vec![Problem {
                code: ErrorCode::ValidationFailed,
                surface_id: self.id.clone(),
                component_id: None,
                path: "/value".to_owned(),
                message: "The data of a surface is an object.".to_owned(),
            }]);
        }
        let body = json!({ "surfaceId": self.id, "path": path, "value": value });
        self.page.check(&message("updateDataModel", body))?;
        Ok(self)
    }

    /// The whole surface as one `createSurface`, which draws it on a page that does not have it.
    ///
    /// # Errors
    ///
    /// Every reason a page would refuse it, with every rule of [`ValidationConfig::strict`] held: a missing
    /// root, a child that is not there, a component that nothing names. The last one is let through in a surface that
    /// was made [of messages](Self::from_messages): an update may have left it behind, a page still has it, and a later
    /// update may name it again. No page draws it until then. `agui::PageSurfaces` says so beside the paint, and then
    /// a page does not report it as a mistake.
    pub fn paint(&self) -> Result<AgentToRendererMessage, Vec<Problem>> {
        let mut body = self.creation();
        let components = self.components.iter().filter_map(|id| self.get(id));
        body["components"] = components.cloned().collect();
        let data = self.model();
        if data != json!({}) {
            body["dataModel"] = data;
        }
        let message = message("createSurface", body);
        let rules = ValidationConfig {
            allow_orphan_components: self.is_of_messages,
            ..ValidationConfig::strict()
        };
        Validator::new(self.catalogs.clone(), rules).check(&message)?;
        typed(message)
    }

    /// The body of a `createSurface` for an empty one.
    fn creation(&self) -> Value {
        let mut body = json!({ "surfaceId": self.id });
        if let Some(id) = self.catalog_id() {
            body["catalogId"] = json!(id);
        }
        if self.send_data_model {
            body["sendDataModel"] = json!(true);
        }
        body
    }

    pub(crate) fn id(&self) -> &str {
        &self.id
    }

    #[cfg(any(feature = "agui", feature = "ssr"))]
    pub(crate) fn catalogs(&self) -> &[Arc<Catalog>] {
        &self.catalogs
    }

    pub(crate) fn catalog_id(&self) -> Option<&str> {
        self.catalogs.first().map(|catalog| catalog.id())
    }

    pub(crate) fn returns_data(&self) -> bool {
        self.send_data_model
    }

    pub(crate) fn component_ids(&self) -> &[String] {
        &self.components
    }

    pub(crate) fn get(&self, id: &str) -> Option<&Value> {
        self.state()?.component(id)
    }

    /// Its data now.
    pub(crate) fn model(&self) -> Value {
        self.state().map_or_else(|| json!({}), SurfaceState::data)
    }

    /// A page that shows it.
    pub(crate) fn page(&self) -> Validator {
        self.page.clone()
    }

    pub(crate) fn state(&self) -> Option<&SurfaceState> {
        self.page.surface(&self.id)
    }
}

impl Surface {
    /// A surface as a validator holds it: what a thread sent of it, message by message. `data` stands in place
    /// of the data that was sent, where the page returned what it has now. `None` when it cannot be made, and
    /// whoever asked then paints in full.
    #[cfg(feature = "agui")]
    pub(crate) fn recalled(
        id: &str,
        held: &SurfaceState,
        catalogs: &[Arc<Catalog>],
        data: Option<Value>,
    ) -> Option<Self> {
        let mut made = creation(id, held);
        if let Some(data) = data {
            made["createSurface"]["dataModel"] = data;
        }
        // The surface's own catalog comes first.
        let mut ordered = catalogs.to_vec();
        ordered.sort_by_key(|catalog| Some(catalog.id()) != held.catalog_id());
        let mut page = Validator::new(ordered.clone(), ValidationConfig::outgoing());
        page.check(&made).ok()?;
        let mut components: Vec<String> = held.component_ids().map(str::to_owned).collect();
        components.sort_unstable();
        let mut surface = Self {
            id: id.to_owned(),
            catalogs: ordered,
            send_data_model: held.sends_data_model(),
            components,
            is_of_messages: true,
            page,
        };
        surface.excuse_left_behind();
        Some(surface)
    }
}

pub(crate) fn message(kind: &str, body: Value) -> Value {
    json!({ "version": PROTOCOL_VERSION, kind: body })
}

/// A surface that a `Validator` holds, as the one message that creates it: with its catalog, all of its
/// components and data, and `sendDataModel` if it was created with it. A validator keeps no other setting.
#[cfg(any(feature = "agent", feature = "agui"))]
pub(crate) fn creation(id: &str, surface: &SurfaceState) -> Value {
    let mut ids: Vec<&str> = surface.component_ids().collect();
    ids.sort_unstable();
    let components: Vec<&Value> = ids
        .into_iter()
        .filter_map(|id| surface.component(id))
        .collect();
    let mut body = json!({ "surfaceId": id, "dataModel": surface.data() });
    if !components.is_empty() {
        // The list of a message has one component at least.
        body["components"] = json!(components);
    }
    if let Some(catalog) = surface.catalog_id() {
        body["catalogId"] = json!(catalog);
    }
    if surface.sends_data_model() {
        body["sendDataModel"] = json!(true);
    }
    message("createSurface", body)
}

/// A message that passed its check, as its type.
pub(crate) fn typed<T: for<'de> Deserialize<'de>>(message: Value) -> Result<T, Vec<Problem>> {
    T::deserialize(message).map_err(|error| {
        vec![Problem {
            code: ErrorCode::ValidationFailed,
            surface_id: String::new(),
            component_id: None,
            path: String::new(),
            message: error.to_string(),
        }]
    })
}
