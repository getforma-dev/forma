//! The loop: ask, check, and ask again with what was wrong.

use std::fmt;
use std::sync::Arc;

use serde_json::{json, Value};

use super::answer::{
    made_up_bindings, messages, not_a_models, refused_patterns, size, too_large, APP, MAX_ANSWER,
};
use super::model::{Message, ModelRequest, Provider, Reply};
use super::repair::{report, Refusal};
use super::shape::shape;
use super::tool::ToolDefinition;
use super::usage::Usage;
use crate::check::operation;
use crate::types::ErrorCode;
use crate::{Catalog, CatalogError, Problem, Validator, PROTOCOL_VERSION};

/// How often the model may correct one drawing. Each time is a paid call, so a drawing costs at most
/// three.
pub const MAX_REPAIRS: usize = 2;

/// What holds for every catalog. The catalog's own part is written by its generator.
const RULES: &str = include_str!("rules.md");

/// What a model is told only when its screen is drawn while it writes: the order that shows something early.
const ORDER: &str = include_str!("rules-streaming.md");

/// All that the requests about one catalog have in common. Make it once, when the server starts.
#[derive(Clone)]
pub struct ModelKit {
    catalog: Arc<Catalog>,
    pub(super) tool: ToolDefinition,
    pub(super) system: String,
    /// Where the catalog's instructions stand in `system`.
    pub(super) instructions: &'static str,
    /// What the application added, each on a line of its own.
    words: String,
}

impl fmt::Debug for ModelKit {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        let mut shown = formatter.debug_struct("ModelKit");
        shown
            .field("catalog", &self.catalog.id())
            .finish_non_exhaustive()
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
        let catalog = Catalog::from_json(document)?;
        if !instructions.contains(&json!(catalog.id()).to_string()) {
            let says = "is not the catalog that the instructions are for";
            return Err(CatalogError::new("/catalogId", says));
        }
        Ok(Self {
            tool: ToolDefinition::new(document, &catalog),
            catalog: Arc::new(catalog),
            system: format!("{RULES}\n{instructions}"),
            instructions,
            words: String::new(),
        })
    }

    /// Adds the application's own words to the system role: its subject, its tone, the names of the
    /// actions it handles.
    #[must_use]
    pub fn with(mut self, words: &'static str) -> Self {
        self.system.push('\n');
        self.system.push_str(words);
        self.words.push('\n');
        self.words.push_str(words);
        self
    }

    /// Tells the model that its screen is drawn while it writes, and in which order to write then. For a kit
    /// whose drawings go through [`stream`](Self::stream). The text of every other kit stays as it is.
    #[must_use]
    pub fn streaming(mut self) -> Self {
        let (instructions, words) = (self.instructions, &self.words);
        self.system = format!("{RULES}{ORDER}\n{instructions}{words}");
        self
    }

    /// The catalog, for the [`Validator`] of a page.
    #[must_use]
    pub fn catalog(&self) -> &Arc<Catalog> {
        &self.catalog
    }

    /// The tool that every request offers.
    #[must_use]
    pub fn tool(&self) -> &ToolDefinition {
        &self.tool
    }

    /// Has the model draw one surface, and gives the messages to send to the page, in order.
    ///
    /// An answer stands or falls as a whole. The messages before the first wrong one are undone with
    /// it, `page` stays as it was, and the model writes all of them again. So nothing that is returned
    /// was ever half of a screen, and nothing has to be taken back from a page.
    ///
    /// `attempts` gets one entry for each call, as soon as it is answered. It is an argument and not a
    /// part of the result, so that a run that is dropped halfway still leaves what the calls before cost.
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
        let start = Start::new(&self.catalog, page, drawing).map_err(DrawError::Application)?;
        let asked = drawing.conversation.iter();
        let mut conversation: Vec<Message> =
            asked.map(|message| message.taken_by(provider)).collect();
        conversation.push(Message::User(start.describe()));
        let asked = conversation.len();

        let mut repairs = 0;
        loop {
            let request = ModelRequest {
                system: &self.system,
                tool: &self.tool,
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
            let refusal = match start.judge(&reply) {
                Ok((messages, after)) => {
                    attempts.push(Attempt::new(reply.usage, Outcome::Valid));
                    *page = after;
                    return Ok(messages);
                }
                Err(refusal) => refusal,
            };
            attempts.push(Attempt::new(reply.usage, Outcome::of(&refusal)));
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
            conversation.push(Message::User(report(
                &refusal,
                quoted.as_deref(),
                self.instructions,
            )));
        }
    }
}

/// The answer as the model wrote it. One that was cut off or is too large would only be paid for again. One
/// that is no JSON is not sent back either: a model that has it in front of it writes it again with its
/// mistake, and the report says where the text broke.
pub(super) fn quote(reply: &Reply) -> Option<String> {
    let is_json = |call: &super::model::ToolCall| {
        serde_json::from_str::<serde::de::IgnoredAny>(&call.arguments).is_ok()
    };
    let worth_it = !reply.calls.is_empty()
        && !reply.cut_off
        && size(reply) <= MAX_ANSWER
        && reply.calls.iter().all(is_json);
    let calls = reply.calls.iter().map(|call| call.arguments.as_str());
    worth_it.then(|| calls.collect::<Vec<_>>().join("\n"))
}

/// One thing to draw: a new surface, or a change to one the page has.
#[derive(Clone)]
pub struct Drawing {
    pub(super) surface_id: String,
    pub(super) conversation: Vec<Message>,
    data: Option<Value>,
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
            send_data_model: false,
        }
    }

    /// Data the application has: the result of a query, a record, a list. It goes to the page under
    /// `/app` in the surface's data, in place of what was there.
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
    #[must_use]
    pub fn with_data(mut self, data: Value) -> Self {
        self.data = Some(data);
        self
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
    /// The page's surfaces, with the application's data in the surface when that is there.
    page: Validator,
    /// The message that put it there.
    pub(super) first: Option<Value>,
    /// The application's data: the new one, or what the surface has.
    app: Option<Value>,
}

impl<'a> Start<'a> {
    /// Sends what the application gave through the validator first. A mistake in it is not the model's,
    /// and no call is made.
    pub(super) fn new(
        catalog: &Catalog,
        page: &Validator,
        drawing: &'a Drawing,
    ) -> Result<Self, Vec<Problem>> {
        let id = drawing.surface_id.as_str();
        let mut page = page.clone();
        let surface = page.surface(id);
        let Some(surface) = surface else {
            let mut create = json!({ "surfaceId": id, "catalogId": catalog.id() });
            drawing.complete_create(&mut create);
            let create = json!({ "version": PROTOCOL_VERSION, "createSurface": create });
            fits(&create, id)?;
            page.clone().check(&create)?;
            return Ok(Self {
                drawing,
                page,
                first: None,
                app: drawing.data.clone(),
            });
        };
        if surface.catalog_id() != Some(catalog.id()) {
            return Err(vec![Problem {
                code: ErrorCode::CatalogNotFound,
                surface_id: id.to_owned(),
                component_id: None,
                path: String::new(),
                message: "The surface was created with another catalog than the kit's.".to_owned(),
            }]);
        }
        let before = surface.data().get(APP).cloned();
        // Also when it is what was sent before: a person may have typed over it in the page.
        let first = drawing.data.as_ref().map(|data| {
            let body = json!({ "surfaceId": id, "path": format!("/{APP}"), "value": data });
            json!({ "version": PROTOCOL_VERSION, "updateDataModel": body })
        });
        if let Some(first) = &first {
            fits(first, id)?;
            page.check(first)?;
        }
        Ok(Self {
            drawing,
            page,
            first,
            app: drawing.data.clone().or(before),
        })
    }

    /// What the model is told about the surface. It comes from a page and from data, so it is a message
    /// of the conversation.
    pub(super) fn describe(&self) -> String {
        let id = &self.drawing.surface_id;
        let mut text = match self.page.surface(id) {
            None => format!("The surface {id:?} is not there yet. Create it with `createSurface`."),
            Some(surface) => {
                let mut ids: Vec<&str> = surface.component_ids().collect();
                ids.sort_unstable();
                let components: Vec<_> =
                    ids.iter().filter_map(|id| surface.component(id)).collect();
                let mut data = surface.data();
                if let Some(data) = data.as_object_mut() {
                    data.remove(APP);
                }
                format!(
                    "The surface {id:?} is on the screen. Its components:\n{}\nYour data in it:\n{data}",
                    json!(components)
                )
            }
        };
        if let Some(app) = &self.app {
            text.push_str(&format!(
                "\nThe application's data under \"/{APP}\" has this shape:\n{}",
                shape(app)
            ));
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
        if let Some(create) = message.get_mut("createSurface") {
            self.drawing.complete_create(create);
        }
        let says = ". What the application adds to it counts. Send less in it, and the rest in a message after it.";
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
        let messages = messages(reply).map_err(Refusal::Unreadable)?;
        for (index, mut message) in messages.into_iter().enumerate() {
            let taken = self.take(&mut page, &mut message);
            taken.map_err(|problems| Refusal::Refused {
                message: Some((
                    index,
                    operation(&message).map_or(Value::Null, |(_, body)| body.clone()),
                )),
                problems,
            })?;
            sent.push(message);
        }
        let whole = |problems| Refusal::Refused {
            message: None,
            problems,
        };
        page.complete(id).map_err(whole)?;
        // A surface without any component is complete for the validator, and shows a person nothing.
        let root = page
            .surface(id)
            .and_then(|surface| surface.component("root"));
        if root.is_none() {
            return Err(whole(vec![Problem {
                code: ErrorCode::IntegrityError,
                surface_id: id.to_owned(),
                component_id: None,
                path: String::new(),
                message: "The surface has no component \"root\", so there is nothing to see."
                    .to_owned(),
            }]));
        }
        Ok((sent, page))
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
    /// Adds the application's part to the body of a `createSurface`.
    fn complete_create(&self, body: &mut Value) {
        let Some(body) = body.as_object_mut() else {
            return;
        };
        if self.send_data_model {
            body.insert("sendDataModel".to_owned(), json!(true));
        }
        if let Some(data) = &self.data {
            let own = body.entry("dataModel").or_insert_with(|| json!({}));
            // A data model that is no object is the validator's to report.
            if let Some(own) = own.as_object_mut() {
                own.insert(APP.to_owned(), data.clone());
            }
        }
    }
}

/// One call of the model, for a log. It has no text of the prompt or the answer.
#[derive(Debug, Clone, PartialEq, Eq)]
#[non_exhaustive]
pub struct Attempt {
    /// What it cost. Empty when the provider failed.
    pub usage: Usage,
    /// What became of it.
    pub outcome: Outcome,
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
    pub(super) fn of(refusal: &Refusal) -> Self {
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
        Self { usage, outcome }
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
        write!(formatter, "{outcome}, {}", self.usage)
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
