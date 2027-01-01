//! The loop: ask, check, and ask again with what was wrong.

use std::fmt;
use std::sync::Arc;

use serde_json::{json, Map, Value};

use super::answer::{
    arguments, in_answer, made_up_bindings, not_a_models, refused_patterns, too_large, written, APP,
};
use super::catalogs::{as_a_model_writes, name_catalogs, told, Source};
use super::logged::{place, without_data};
use super::model::{Message, ModelRequest, Provider, Reply};
use super::placed::{describe, Placed};
use super::repair::{report, Refusal};
use super::tool::{tools, ToolDefinition};
use super::usage::Usage;
use crate::catalog::is_identifier;
use crate::dataset::{Dataset, Figure, CATALOG_ID};
use crate::types::ErrorCode;
use crate::{Catalog, CatalogError, Problem, Validator, PROTOCOL_VERSION};

/// How often the model may correct one drawing. Each time is a paid call, so a drawing costs at most
/// three.
pub const MAX_REPAIRS: usize = 2;

/// What holds for every catalog. The catalog's own part is written by its generator.
const RULES: &str = include_str!("rules.md");

/// What a model is told only when its screen is drawn while it writes: the order that shows something early.
const ORDER: &str = include_str!("rules-streaming.md");

/// All that the requests about the catalogs of one surface have in common. Make it once, when the server starts.
#[derive(Clone)]
pub struct ModelKit {
    /// The catalog of the surface, and then the further ones in the order of their ids.
    sources: Vec<Source>,
    /// The same catalogs, for the [`Validator`] of a page.
    catalogs: Vec<Arc<Catalog>>,
    /// The tool for a surface that is not there yet, and the one for a surface that is up.
    tools: [ToolDefinition; 2],
    pub(super) system: String,
    /// What the application added, each on a line of its own.
    words: String,
    /// Whether the model is told the order that shows something early.
    streams: bool,
    /// Whether the schema of the tool has every setting of every component.
    whole: bool,
}

impl fmt::Debug for ModelKit {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        let ids: Vec<&str> = self.catalogs.iter().map(|catalog| catalog.id()).collect();
        let mut shown = formatter.debug_struct("ModelKit");
        shown.field("catalogs", &ids).finish_non_exhaustive()
    }
}

impl ModelKit {
    /// A catalog's document and the `instructions.md` that was generated with it.
    ///
    /// The text is `&'static str` because it goes into the system role: it is part of the program,
    /// through `include_str!`, and text that arrives while the server runs does not fit in.
    ///
    /// ```compile_fail,E0597
    /// # use forma_a2ui::agent::ModelKit;
    /// fn add(kit: ModelKit, from_the_page: String) -> ModelKit {
    ///     kit.with(&from_the_page)
    /// }
    /// ```
    ///
    /// # Errors
    ///
    /// What is wrong with the document, or that the instructions do not name its `catalogId`.
    pub fn new(document: &Value, instructions: &'static str) -> Result<Self, CatalogError> {
        let source = Source::read(document, instructions)?;
        Ok(Self::of(vec![source], String::new(), false, false))
    }

    /// The kit of these catalogs, of which the first is the surface's. What a model is told is written here, and
    /// nowhere else, so it never depends on the order in which a kit was put together.
    fn of(sources: Vec<Source>, words: String, streams: bool, whole: bool) -> Self {
        let order = if streams { ORDER } else { "" };
        Self {
            system: format!("{RULES}{order}\n{}{words}", told(&sources)),
            tools: tools(&sources, whole),
            catalogs: sources.iter().map(|it| it.catalog.clone()).collect(),
            sources,
            words,
            streams,
            whole,
        }
    }

    /// Adds a catalog whose components a model may put on the same screen, beside and inside those of the first:
    /// a table of another catalog under a heading of this one. The first catalog stays the surface's.
    ///
    /// A model is told of all the components and names no catalog. The kit writes `@catalogId` beside each component
    /// that is not of the surface's catalog, and `catalogId` beside each call of a function that only a further
    /// catalog has. A call without one is a call of the surface's catalog, wherever it stands: that is how a page
    /// reads it.
    ///
    /// The page needs every catalog of the kit: make its [`Validator`] with [`catalogs`](Self::catalogs).
    ///
    /// # Errors
    ///
    /// As [`new`](Self::new), and when the kit cannot tell from a name which catalog is meant: it has this catalog
    /// already, a component of this name, or a function of this name that is described differently. The error
    /// names both catalogs.
    pub fn with_catalog(
        self,
        document: &Value,
        instructions: &'static str,
    ) -> Result<Self, CatalogError> {
        let source = Source::read(document, instructions)?;
        let mut sources = self.sources;
        for known in &sources {
            source.clash(known)?;
        }
        // In the order of their ids, so that two kits of the same catalogs tell a model the same.
        let further = sources.get(1..).unwrap_or_default();
        let at = further.partition_point(|known| known.catalog.id() < source.catalog.id());
        sources.insert(at + 1, source);
        Ok(Self::of(sources, self.words, self.streams, self.whole))
    }

    /// Adds the application's own words to the system role: its subject, its tone, the names of the
    /// actions it handles.
    #[must_use]
    pub fn with(mut self, words: &'static str) -> Self {
        self.words.push('\n');
        self.words.push_str(words);
        Self::of(self.sources, self.words, self.streams, self.whole)
    }

    /// Tells the model that its screen is drawn while it writes, and in which order to write then. For a kit
    /// whose drawings go through [`stream`](Self::stream). The text of every other kit stays as it is.
    #[must_use]
    pub fn streaming(self) -> Self {
        Self::of(self.sources, self.words, true, self.whole)
    }

    /// The catalog of the surface: the one that [`new`](Self::new) was given.
    #[must_use]
    pub fn catalog(&self) -> &Arc<Catalog> {
        &self.catalogs[0]
    }

    /// Every catalog of the kit, for the [`Validator`] of a page. The surface's is the first.
    #[must_use]
    pub fn catalogs(&self) -> &[Arc<Catalog>] {
        &self.catalogs
    }

    /// The generated instructions of each catalog, in which a report finds what a setting takes.
    pub(super) fn instructions(&self) -> Vec<&'static str> {
        self.sources.iter().map(|it| it.instructions).collect()
    }

    /// Writes every setting of every component into the schema of the tool, for a provider that holds its
    /// model to the schema while it writes. Without it the schema names the components, and their settings
    /// stand only in the instructions: that is as valid, and a third shorter for the model to read.
    #[must_use]
    pub fn whole_schema(self) -> Self {
        Self::of(self.sources, self.words, self.streams, true)
    }

    /// Writes the catalog beside what a model wrote for a further catalog of the kit.
    pub(super) fn name_catalogs(&self, message: &mut Value) {
        name_catalogs(message, &self.sources);
    }

    /// The two forms of the tool: for a surface that is not there yet, and for one that is up. A request
    /// offers the one that applies, as [`ModelRequest::tool`].
    #[must_use]
    pub fn tools(&self) -> &[ToolDefinition; 2] {
        &self.tools
    }

    /// The tool that a drawing on this start offers.
    pub(super) fn tool_for(&self, start: &Start<'_>) -> &ToolDefinition {
        &self.tools[usize::from(!start.is_new())]
    }

    /// Has the model draw one surface, and gives the messages to send to the page, in order.
    ///
    /// The model writes the components and the data of the surface, and the kit writes the messages of the
    /// standard from them: one `createSurface` for a surface that is not there yet, and for one that is up
    /// what changes in its data and then its components. The version, the surface and the catalog are the
    /// application's, so no answer names another one.
    ///
    /// An answer stands or falls as a whole. What was right in it is undone with what was wrong, `page`
    /// stays as it was, and the model writes all of it again. So nothing that is returned was ever half of
    /// a screen, and nothing has to be taken back from a page.
    ///
    /// `attempts` gets one entry for each call, as soon as it is answered. It is an argument and not a
    /// part of the result, so that a drawing that is dropped halfway still leaves what the calls before cost. Where the
    /// list itself is dropped with the run, write it to your log when it is dropped.
    ///
    /// # Errors
    ///
    /// [`DrawError`]. Then `page` is as it was, and there is nothing to send.
    pub async fn draw<P: Provider>(
        &self,
        provider: &P,
        page: &mut Validator,
        drawing: &Drawing,
        attempts: &mut Vec<Attempt>,
    ) -> Result<Vec<Value>, DrawError<P::Error>> {
        let start = Start::new(self, page, drawing).map_err(DrawError::Application)?;
        let asked = drawing.conversation.iter();
        let mut conversation: Vec<Message> =
            asked.map(|message| message.taken_by(provider)).collect();
        conversation.push(Message::User(start.describe()));
        let asked = conversation.len();

        let mut repairs = 0;
        loop {
            let request = ModelRequest {
                system: &self.system,
                tool: self.tool_for(&start),
                messages: &conversation,
            };
            let answer = provider.answer(&request).await;
            let reply = match answer {
                Ok(reply) => reply,
                Err(error) => {
                    attempts.push(Attempt::new(Usage::default(), Outcome::NoAnswer));
                    return Err(DrawError::Provider(error));
                }
            };
            let mut attempt = Attempt::new(reply.usage, Outcome::Valid);
            let refusal = match start.judge(&reply) {
                Ok((messages, after)) => {
                    attempt.without_data = start.without_data(&after);
                    attempts.push(attempt);
                    *page = after;
                    return Ok(messages);
                }
                Err(refusal) => refusal,
            };
            attempt.refused(&refusal);
            attempts.push(attempt);
            if repairs == MAX_REPAIRS {
                return Err(DrawError::Refused(match refusal {
                    Refusal::Unreadable(_) => Vec::new(),
                    Refusal::Refused { problems, .. } => problems,
                }));
            }
            repairs += 1;
            // Only the last answer goes back. The one before it was wrong too, and would be paid for again.
            conversation.truncate(asked);
            let quoted = quote(&reply);
            let says = report(&refusal, quoted.as_deref(), &self.instructions());
            conversation.push(Message::User(says));
        }
    }
}

/// The answer as the model wrote it, when it could be read. One that was cut off or is too large would only
/// be paid for again. One that is no JSON is not sent back either: a model that has it in front of it writes
/// it again with its mistake, and the report says where the text broke.
pub(super) fn quote(reply: &Reply) -> Option<String> {
    let call = arguments(reply).ok().and(reply.calls.first())?;
    Some(call.arguments.clone())
}

/// One thing to draw: a new surface, or a change to one the page has.
#[derive(Clone)]
pub struct Drawing {
    pub(super) surface_id: String,
    pub(super) conversation: Vec<Message>,
    data: Option<Value>,
    /// The tables and figures that stand beside `data` under `/app`.
    placed: Vec<Placed>,
    send_data_model: bool,
}

impl fmt::Debug for Drawing {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        let mut shown = formatter.debug_struct("Drawing");
        shown.field("surface_id", &self.surface_id);
        shown
            .field("conversation", &self.conversation)
            .finish_non_exhaustive()
    }
}

impl Drawing {
    /// The surface, whose id the application chooses, and what was said so far. The kit adds what is on
    /// that surface now.
    #[must_use]
    pub fn new(surface_id: impl Into<String>, conversation: Vec<Message>) -> Self {
        Self {
            surface_id: surface_id.into(),
            conversation,
            data: None,
            placed: Vec::new(),
            send_data_model: false,
        }
    }

    /// The surface that it draws.
    #[must_use]
    pub fn surface_id(&self) -> &str {
        &self.surface_id
    }

    /// Data the application has: the result of a query, a record, a list. It goes to the page under
    /// `/app` in the surface's data, in place of what was there, tables and figures of an earlier drawing included.
    ///
    /// The model is told its shape: the names, the types and how long each list is. It is told no value,
    /// and cannot send one either, so no figure on the screen is retyped. Say in the conversation what the
    /// model has to know to write a sentence about it. Data that stands elsewhere on a surface is the
    /// model's own, and it reads that with its values when it changes the surface.
    ///
    /// An input may be bound to it. What a person types there replaces the value in the page and not in the
    /// [`Validator`], so what comes back from under `/app` is the person's. Each drawing with data sends all
    /// of it again and so takes back what was typed; one without leaves it.
    ///
    /// The data has to fit into one event, about a megabyte of JSON, and so does the data together with a
    /// `createSurface`.
    ///
    /// A kit that has the catalog "Forma Data" tells one member of it otherwise: a table or a figure in the form
    /// that [`dataset`](crate::dataset) writes is told in one line, with its headings and no cell, as
    /// [`with_dataset`](Self::with_dataset) tells one, without a sentence.
    #[must_use]
    pub fn with_data(mut self, data: Value) -> Self {
        self.data = Some(data);
        self
    }

    /// A table that the application has, for a `Table` of the catalog "Forma Data". It goes to the page as
    /// `/app/<name>`, beside what [`with_data`](Self::with_data) places and beside other tables and figures.
    ///
    /// By its shape a series by week and a list of depots read alike. So in place of the shape the model gets one
    /// line: the sentence, how many rows there are, and each column with its heading, its kind, its unit and its
    /// order. A table that is cut says so, `200 of 12,400 rows`, so that a model does not name a part as the whole.
    /// No cell is told. A heading is, so do not make columns out of a person's data.
    ///
    /// `sentence` says what the table is, in a few words: "Parcels delivered in each week". It is your text and it
    /// goes to the model, so write it yourself, and put nothing into it that a person typed.
    ///
    /// **What one drawing places is all that stands under `/app` afterwards.** So a drawing that adds a table to a
    /// screen places everything again that the screen still shows: the tables and figures of before, and the data of
    /// `with_data`. What is left out is gone from the page, and a component that is bound to it shows nothing. The
    /// answer is valid all the same, and [`Attempt::without_data`] names each such component for your log. A later
    /// drawing that places nothing leaves all of it there, and a kit with that catalog tells its model the same line
    /// again, without the sentence: the form of the data says what it is. It says so of every table and figure under
    /// `/app` that has this form, whoever wrote it.
    ///
    /// A name that is no identifier, or that is placed twice, is a [`DrawError::Application`], and no model is
    /// asked. So is a table beside data of `with_data` that is no object.
    #[must_use]
    pub fn with_dataset(
        mut self,
        name: impl Into<String>,
        sentence: impl Into<String>,
        dataset: &Dataset,
    ) -> Self {
        let (name, sentence, value) = (name.into(), sentence.into(), dataset.placed());
        self.placed.push(Placed {
            name,
            sentence,
            value,
        });
        self
    }

    /// One number that the application has, for a `Figure` of the catalog "Forma Data". It is placed as a table
    /// is with [`with_dataset`](Self::with_dataset), and like one it takes the place of all that earlier drawings
    /// placed: place again what the screen still shows. The model is told its unit, whether it has the number of the
    /// period before, and for which period. It is told neither number, nor the application's own text of one.
    #[must_use]
    pub fn with_figure(
        mut self,
        name: impl Into<String>,
        sentence: impl Into<String>,
        figure: &Figure,
    ) -> Self {
        let (name, sentence, value) = (name.into(), sentence.into(), figure.placed());
        self.placed.push(Placed {
            name,
            sentence,
            value,
        });
        self
    }

    /// All that this drawing places under `/app`, or why it cannot be placed. `None` when it places nothing.
    fn app(&self) -> Result<Option<Value>, Vec<Problem>> {
        if self.placed.is_empty() {
            return Ok(self.data.clone());
        }
        let refuse = |says: String| {
            vec![Problem {
                code: ErrorCode::ValidationFailed,
                surface_id: self.surface_id.clone(),
                component_id: None,
                path: format!("/{APP}"),
                message: says,
            }]
        };
        let mut app = match &self.data {
            None => Map::new(),
            Some(Value::Object(members)) => members.clone(),
            Some(_) => {
                let says = "A table or a figure is placed beside the data of `with_data`, and that data is no object.";
                return Err(refuse(says.to_owned()));
            }
        };
        for placed in &self.placed {
            let name = &placed.name;
            if !is_identifier(name) {
                return Err(refuse(format!("{name:?} is no name to place a table or a figure under: a name is a letter or _, then letters, digits and _.")));
            }
            if app.insert(name.clone(), placed.value.clone()).is_some() {
                return Err(refuse(format!(
                    "{name:?} is placed twice under \"/{APP}\"."
                )));
            }
        }
        Ok(Some(Value::Object(app)))
    }

    /// Creates the surface with `sendDataModel`: what a person types into it then comes with each
    /// request. Only the application can ask for that. It has no effect on a surface that is there.
    #[must_use]
    pub fn with_send_data_model(mut self) -> Self {
        self.send_data_model = true;
        self
    }
}

/// The page before the model draws.
pub(super) struct Start<'a> {
    drawing: &'a Drawing,
    kit: &'a ModelKit,
    /// The page's surfaces, with the application's data in the surface when that is there.
    page: Validator,
    /// The message that put it there.
    pub(super) first: Option<Value>,
    /// What this drawing places under `/app`, if anything.
    placed: Option<Value>,
    /// The application's data: the new one, or what the surface has.
    app: Option<Value>,
}

impl<'a> Start<'a> {
    /// Sends what the application gave through the validator first. A mistake in it is not the model's,
    /// and no call is made.
    pub(super) fn new(
        kit: &'a ModelKit,
        page: &Validator,
        drawing: &'a Drawing,
    ) -> Result<Self, Vec<Problem>> {
        let id = drawing.surface_id.as_str();
        let catalog = kit.catalog();
        let not_found = |says: String| {
            vec![Problem {
                code: ErrorCode::CatalogNotFound,
                surface_id: id.to_owned(),
                component_id: None,
                path: String::new(),
                message: says,
            }]
        };
        // A page without the surface's catalog is told by the check of the `createSurface`, as before.
        let further = kit.catalogs().iter().skip(1);
        if let Some(missing) = further.map(|it| it.id()).find(|id| !page.has_catalog(id)) {
            return Err(not_found(format!("The page lacks the catalog {missing:?}, which the kit has. Give its `Validator` the catalogs of the kit.")));
        }
        let placed = drawing.app()?;
        let mut page = page.clone();
        let surface = page.surface(id);
        let Some(surface) = surface else {
            let mut create = json!({ "surfaceId": id, "catalogId": catalog.id() });
            drawing.complete_create(&mut create, placed.as_ref());
            let create = json!({ "version": PROTOCOL_VERSION, "createSurface": create });
            fits(&create, id)?;
            page.clone().check(&create)?;
            return Ok(Self {
                drawing,
                kit,
                page,
                first: None,
                app: placed.clone(),
                placed,
            });
        };
        if surface.catalog_id() != Some(catalog.id()) {
            let says = "The surface was created with another catalog than the kit's.";
            return Err(not_found(says.to_owned()));
        }
        let before = surface.data().get(APP).cloned();
        // Also when it is what was sent before: a person may have typed over it in the page.
        let first = placed.as_ref().map(|data| {
            let body = json!({ "surfaceId": id, "path": format!("/{APP}"), "value": data });
            json!({ "version": PROTOCOL_VERSION, "updateDataModel": body })
        });
        if let Some(first) = &first {
            fits(first, id)?;
            page.check(first)?;
        }
        Ok(Self {
            drawing,
            kit,
            page,
            first,
            app: placed.clone().or(before),
            placed,
        })
    }

    /// Whether the surface is not there yet. Then the answer is a whole screen, and else a change.
    pub(super) fn is_new(&self) -> bool {
        self.page.surface(&self.drawing.surface_id).is_none()
    }

    /// What the model is told about the screen. It comes from a page and from data, so it is a message
    /// of the conversation. The surface has no name in it: the application writes that itself.
    pub(super) fn describe(&self) -> String {
        let id = &self.drawing.surface_id;
        let mut text = match self.page.surface(id) {
            None => "No screen is up yet. Draw a new one.".to_owned(),
            Some(surface) => {
                let mut ids: Vec<&str> = surface.component_ids().collect();
                ids.sort_unstable();
                // As a model writes them: the catalog beside one is the kit's to write.
                let components = ids.iter().filter_map(|id| surface.component(id));
                let components: Vec<Value> = components
                    .map(|component| as_a_model_writes(component, &self.kit.sources))
                    .collect();
                let mut data = surface.data();
                if let Some(data) = data.as_object_mut() {
                    data.remove(APP);
                }
                format!(
                    "A screen is up. Change it. Its components:\n{}\nYour data in it:\n{data}",
                    json!(components)
                )
            }
        };
        if let Some(app) = &self.app {
            // A kit that can draw a table knows one again by its form, also when this drawing did not place it.
            let mut catalogs = self.kit.catalogs().iter();
            let by_form = catalogs.any(|catalog| catalog.id() == CATALOG_ID);
            text.push_str(&describe(app, &self.drawing.placed, by_form));
        }
        text
    }

    /// Holds one message to what a model may send, and then `page` to it. What the application adds to a
    /// `createSurface` is in the message afterwards.
    ///
    /// `page` has taken the message only when this is `Ok`: a page cannot give back what it took.
    pub(super) fn take(
        &self,
        page: &mut Validator,
        message: &mut Value,
    ) -> Result<(), Vec<Problem>> {
        let id = self.drawing.surface_id.as_str();
        let found = |problems: Vec<Problem>| {
            if problems.is_empty() {
                Ok(())
            } else {
                Err(problems)
            }
        };
        found(not_a_models(message, id, self.app.as_ref()))?;
        self.kit.name_catalogs(message);
        if let Some(create) = message.get_mut("createSurface") {
            self.drawing.complete_create(create, self.placed.as_ref());
        }
        let says = ". What the application adds to it counts. Send fewer components or less data.";
        found(too_large(message, id, says))?;
        // What a validator takes and a model still may not send.
        let mut unseen = made_up_bindings(message, id, self.app.as_ref());
        unseen.extend(refused_patterns(message, id));
        if unseen.is_empty() {
            return page.check(message);
        }
        // What is wrong with the message itself is said first, as before.
        page.clone().check(message)?;
        Err(unseen)
    }

    /// The messages to send and the page after them, or why the answer is refused.
    pub(super) fn judge(&self, reply: &Reply) -> Result<(Vec<Value>, Validator), Refusal> {
        let id = self.drawing.surface_id.as_str();
        let mut page = self.page.clone();
        let mut sent: Vec<Value> = self.first.iter().cloned().collect();
        let arguments = arguments(reply).map_err(Refusal::Unreadable)?;
        let sources = &self.kit.sources;
        let refused = |components: Option<Value>, problems: Vec<Problem>, page: &Validator| {
            let at = |first| place(first, components.as_ref(), page.surface(id), sources);
            Refusal::Refused {
                place: problems.first().and_then(at),
                components,
                problems,
            }
        };
        let of_answer = || Some(arguments.get("components").cloned().unwrap_or_default());
        let catalog = self.is_new().then(|| self.kit.catalog().id());
        let messages = written(&arguments, id, catalog);
        for (mut message, at) in
            messages.map_err(|problems| refused(of_answer(), problems, &page))?
        {
            let taken = self.take(&mut page, &mut message);
            taken.map_err(|problems| {
                let problems = problems.into_iter();
                let problems = problems.map(|one| in_answer(one, &message, &at));
                refused(of_answer(), problems.collect(), &page)
            })?;
            sent.push(message);
        }
        let completed = page.complete(id);
        completed.map_err(|problems| refused(None, problems, &page))?;
        // A surface without any component is complete for the validator, and shows a person nothing.
        let root = page
            .surface(id)
            .and_then(|surface| surface.component("root"));
        if root.is_none() {
            let problem = Problem {
                code: ErrorCode::IntegrityError,
                surface_id: id.to_owned(),
                component_id: None,
                path: String::new(),
                message: "The screen has no component \"root\", so there is nothing to see."
                    .to_owned(),
            };
            return Err(refused(None, vec![problem], &page));
        }
        Ok((sent, page))
    }

    /// What the page after this drawing shows without the application's data that it points at.
    pub(super) fn without_data(&self, after: &Validator) -> Vec<String> {
        let surface = after.surface(&self.drawing.surface_id);
        let sources = &self.kit.sources;
        surface.map_or_else(Vec::new, |it| without_data(it, self.app.as_ref(), sources))
    }
}

/// Whether the application's own message fits into one event.
fn fits(message: &Value, surface_id: &str) -> Result<(), Vec<Problem>> {
    let problems = too_large(message, surface_id, ". It holds the application's data.");
    if problems.is_empty() {
        Ok(())
    } else {
        Err(problems)
    }
}

impl Drawing {
    /// Adds the application's part to the body of a `createSurface`: `placed` is what stands under `/app`.
    fn complete_create(&self, body: &mut Value, placed: Option<&Value>) {
        let Some(body) = body.as_object_mut() else {
            return;
        };
        if self.send_data_model {
            body.insert("sendDataModel".to_owned(), json!(true));
        }
        if let Some(data) = placed {
            let own = body.entry("dataModel").or_insert_with(|| json!({}));
            // A data model that is no object is the validator's to report.
            if let Some(own) = own.as_object_mut() {
                own.insert(APP.to_owned(), data.clone());
            }
        }
    }
}

/// One call of the model, for a log. It has no text of the prompt or the answer: beside numbers and codes only names
/// of the catalogs and names that the application placed its data under.
#[derive(Debug, Clone, PartialEq, Eq)]
#[non_exhaustive]
pub struct Attempt {
    /// What it cost. Empty when the provider failed.
    pub usage: Usage,
    /// What became of it.
    pub outcome: Outcome,
    /// Where the first problem of a refused answer is: the component and the setting, as `Button.action`. For a name
    /// that a model made up it says "a component that no catalog has" or "a setting that Button does not take". `None`
    /// when the problem is about no component.
    pub place: Option<String>,
    /// After a valid answer, what the screen shows without its data: the component, the setting and the name of the
    /// data, as `Table.data "/app/parcels"`. It was drawn before, and this drawing placed data without what it shows:
    /// see [`Drawing::with_dataset`]. A path in a text of `formatString` counts, as `${/app/total}`. Only a path that
    /// begins with `/app` is looked at: one without the first slash, as `app/total`, is not named. Each is named once, and
    /// at most 100.
    pub without_data: Vec<String>,
}

/// What became of an answer.
#[derive(Debug, Clone, PartialEq, Eq)]
#[non_exhaustive]
pub enum Outcome {
    /// It was drawn.
    Valid,
    /// It could not be read: broken JSON, cut off, too large, or no call of the tool.
    Unreadable,
    /// It was refused, for these reasons. Each code is named once.
    Refused(Vec<ErrorCode>),
    /// The provider failed.
    NoAnswer,
    /// It was not over when the drawing was dropped, because the person left or the run was stopped.
    /// Only [`ModelKit::stream`] leaves this. The usage is what the provider had said until then.
    Unfinished,
}

impl Outcome {
    fn of(refusal: &Refusal) -> Self {
        let Refusal::Refused { problems, .. } = refusal else {
            return Self::Unreadable;
        };
        let mut codes: Vec<ErrorCode> = Vec::new();
        for problem in problems {
            if !codes.contains(&problem.code) {
                codes.push(problem.code.clone());
            }
        }
        Self::Refused(codes)
    }
}

impl Attempt {
    pub(super) fn new(usage: Usage, outcome: Outcome) -> Self {
        Self {
            usage,
            outcome,
            place: None,
            without_data: Vec::new(),
        }
    }

    pub(super) fn refused(&mut self, refusal: &Refusal) {
        self.outcome = Outcome::of(refusal);
        if let Refusal::Refused { place, .. } = refusal {
            self.place.clone_from(place);
        }
    }
}

impl fmt::Display for Attempt {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        let outcome = match &self.outcome {
            Outcome::Valid => "valid".to_owned(),
            Outcome::Unreadable => "unreadable".to_owned(),
            Outcome::NoAnswer => "no answer".to_owned(),
            Outcome::Unfinished => "unfinished".to_owned(),
            Outcome::Refused(codes) => format!("refused {}", json!(codes)),
        };
        formatter.write_str(&outcome)?;
        if let Some(place) = &self.place {
            write!(formatter, " in {place}")?;
        }
        if !self.without_data.is_empty() {
            write!(
                formatter,
                ", without data: {}",
                self.without_data.join("; ")
            )?;
        }
        write!(formatter, ", {}", self.usage)
    }
}

/// Why there is nothing to draw. As text it is a fixed sentence, which may go to a page. `Debug` adds the
/// codes: a problem may quote the model, and a provider's error may hold a key, so a log that wants them
/// takes them from the variant.
#[derive(Clone, PartialEq, Eq)]
#[non_exhaustive]
pub enum DrawError<E> {
    /// What the application gave cannot be drawn: its data, the surface, or a catalog the page does not
    /// have. The model was not asked.
    Application(Vec<Problem>),
    /// The provider failed. Its error may hold an address or a key, so it is only here and in no text.
    Provider(E),
    /// No answer was valid, repairs included. What was wrong with the last one. Empty when it could not
    /// be read.
    Refused(Vec<Problem>),
    /// A call of [`Stream::next`](super::Stream::next) was dropped while it waited, which ended the request to
    /// the model. Only [`ModelKit::stream`] gives this.
    Unfinished,
}

impl<E> fmt::Debug for DrawError<E> {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        let (name, problems) = match self {
            Self::Application(problems) => ("Application", problems),
            Self::Provider(_) => return formatter.write_str("Provider(..)"),
            Self::Refused(problems) => ("Refused", problems),
            Self::Unfinished => return formatter.write_str("Unfinished"),
        };
        let codes: Vec<&ErrorCode> = problems.iter().map(|problem| &problem.code).collect();
        formatter.debug_tuple(name).field(&codes).finish()
    }
}

impl<E> fmt::Display for DrawError<E> {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        formatter.write_str(match self {
            Self::Application(_) => "the application's part of the screen is not valid",
            Self::Provider(_) => "the model did not answer",
            Self::Refused(_) => "the model gave no valid screen",
            Self::Unfinished => "the drawing was dropped before the model was done",
        })
    }
}

impl<E> std::error::Error for DrawError<E> {}
