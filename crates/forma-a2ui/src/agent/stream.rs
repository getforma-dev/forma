//! A screen that is on the page while the model still writes it.
//!
//! [`ModelKit::stream`] gives out what is complete in an answer that is still arriving, checked as the whole
//! answer will be. When the answer is over it is judged as [`ModelKit::draw`] judges one, and the page is
//! taken to the screen that was judged, or back to where it was.

use std::future::Future;

use serde_json::{json, Map, Value};

use super::answer::{too_long, update_of, COMPONENTS, DATA_MODEL, MAX_ANSWER};
use super::draw::{quote, Attempt, DrawError, Drawing, ModelKit, Outcome, Start, MAX_REPAIRS};
use super::model::{Message, ModelRequest, Provider, Reply, ToolCall};
use super::reader::{Found, Reader};
use super::repair::{report, Refusal};
use super::settle::{same, settle};
use super::tool::TOOL;
use super::usage::Usage;
use crate::pointer::join;
use crate::surface::message;
use crate::Validator;

/// A provider whose model gives its answer in parts. The application writes this beside [`Provider`], for
/// [`ModelKit::stream`]. One that has only whole answers needs none of it.
///
/// A provider streams the arguments of a tool call as pieces of JSON text. This is how three of them fit:
///
/// | Provider | A call begins | The next piece | The end |
/// |---|---|---|---|
/// | Anthropic Messages | `content_block_start` with a `tool_use` block, which has the `name` | `content_block_delta` whose `delta` is an `input_json_delta`: its `partial_json` | `message_stop`. Each `message_delta` before it, and there can be more than one, may have the `stop_reason` and in `usage` the output tokens so far: `max_tokens` and `model_context_window_exceeded` are cut off, and `refusal` is an error. The input tokens came in `message_start` |
/// | OpenAI Responses | `response.output_item.added` with an item of the type `function_call`, which has the `name` | `response.function_call_arguments.delta`: its `delta` | `response.completed` with the `usage`, or `response.incomplete`, which is cut off |
/// | OpenAI Chat Completions | The first chunk of `delta.tool_calls[i]`, which has `function.name` | `function.arguments` of each chunk with the same `index` | The chunk with a `finish_reason`: `length` is cut off. The usage comes in a chunk of its own when the request asks for it |
///
/// - **Ask for the arguments as they are written.** Some providers hold a parameter back until it is whole
///   unless the tool says otherwise, and this tool has two parameters. With Anthropic, set
///   `eager_input_streaming` on the tool. What then arrives is not checked by the provider. Here it does not
///   have to be.
/// - A provider that gives a call whole, with its arguments as one value, is one [`Piece::Call`] and one
///   [`Piece::Arguments`]. Nothing is on the page early then, and the result is the same.
/// - Text beside the call is the application's to show or to leave. Pieces of another call that arrive in
///   between are kept until the first call is over.
/// - **To drop the parts must end the request.** The kit drops them when a person leaves, when a run is
///   stopped and when an answer is longer than it may be, and a model that writes on is paid for.
///
/// For Anthropic's events, already read from the response as JSON:
///
/// ```
/// use forma_a2ui::agent::{ModelRequest, Piece, Provider, Reply, ReplyParts, StreamingProvider, Usage};
/// use serde_json::Value;
/// # struct Client;
/// # struct Events;
/// # impl Client {
/// #     async fn post(&self, _: &str, _: &ModelRequest<'_>, _: bool) -> Result<Events, std::io::Error> { Ok(Events) }
/// # }
/// # impl Events { async fn next(&mut self) -> Result<Value, std::io::Error> { Ok(Value::Null) } }
///
/// struct MyModel { client: Client }
///
/// /// The response, which closes its connection when it is dropped.
/// struct Answer { events: Events, usage: Usage, stopped: String }
///
/// impl StreamingProvider for MyModel {
///     type Parts = Answer;
///
///     async fn stream(&self, request: &ModelRequest<'_>) -> Result<Answer, std::io::Error> {
///         // As for a whole answer, with `"stream": true`, and `"eager_input_streaming": true` on the tool.
///         let events = self.client.post("…", request, true).await?;
///         Ok(Answer { events, usage: Usage::default(), stopped: String::new() })
///     }
/// }
///
/// impl ReplyParts for Answer {
///     type Error = std::io::Error;
///
///     async fn next(&mut self) -> Result<Piece, std::io::Error> {
///         loop {
///             let event = self.events.next().await?;
///             let tokens = |usage: &Value, name: &str| usage[name].as_u64();
///             match event["type"].as_str() {
///                 Some("message_start") => {
///                     // Tokens that were read from a cache stand beside these: see `Usage::cache_read`.
///                     self.usage = Usage::new(tokens(&event["message"]["usage"], "input_tokens"), None);
///                     return Ok(Piece::Usage(self.usage));
///                 }
///                 Some("content_block_start") if event["content_block"]["type"] == "tool_use" => {
///                     let name = event["content_block"]["name"].as_str().unwrap_or_default();
///                     return Ok(Piece::Call { name: name.to_owned() });
///                 }
///                 Some("content_block_delta") if event["delta"]["type"] == "input_json_delta" => {
///                     let text = event["delta"]["partial_json"].as_str().unwrap_or_default();
///                     return Ok(Piece::Arguments(text.into()));
///                 }
///                 // One or more of them. The last one with a reason has the reason, and the last one the count.
///                 Some("message_delta") => {
///                     if let Some(stopped) = event["delta"]["stop_reason"].as_str() {
///                         self.stopped = stopped.to_owned();
///                     }
///                     let written = tokens(&event["usage"], "output_tokens");
///                     self.usage = Usage::new(self.usage.input_tokens(), written);
///                 }
///                 Some("message_stop") if self.stopped != "refusal" => {
///                     let cut_off = matches!(&*self.stopped, "max_tokens" | "model_context_window_exceeded");
///                     return Ok(Piece::End { cut_off, usage: self.usage });
///                 }
///                 // A refusal, an `error` event, and a response that ends without a `message_stop`.
///                 Some("message_stop" | "error") | None => {
///                     return Err(std::io::ErrorKind::ConnectionAborted.into());
///                 }
///                 _ => {}
///             }
///         }
///     }
/// }
/// # impl Provider for MyModel {
/// #     type Error = std::io::Error;
/// #     async fn answer(&self, _: &ModelRequest<'_>) -> Result<Reply, std::io::Error> { Ok(Reply::default()) }
/// # }
/// ```
pub trait StreamingProvider: Provider {
    /// The answer while it arrives.
    type Parts: ReplyParts<Error = Self::Error> + Send;

    /// Sends one request and gives the answer as it arrives. A repair is asked for with
    /// [`answer`](Provider::answer), because a repaired answer is drawn whole.
    fn stream(
        &self,
        request: &ModelRequest<'_>,
    ) -> impl Future<Output = Result<Self::Parts, Self::Error>> + Send;
}

/// An answer that is still arriving.
pub trait ReplyParts {
    /// Why the answer broke off.
    type Error;

    /// The next piece. It is not asked for again after [`Piece::End`] or an error. An answer that ends
    /// without its end is an error.
    fn next(&mut self) -> impl Future<Output = Result<Piece, Self::Error>> + Send;
}

/// A piece of an answer.
#[derive(Clone, PartialEq, Eq)]
#[non_exhaustive]
pub enum Piece {
    /// The model calls a tool. The pieces of its arguments follow.
    Call {
        /// The tool it names.
        name: String,
    },
    /// The next bytes of the arguments of the call that was named last: JSON text in UTF-8, cut wherever the
    /// provider cut it. They are bytes because that may be inside a character.
    Arguments(Vec<u8>),
    /// What the call cost as far as the provider has said, when it says so before the end. A later one and
    /// the one of the end take its place. A drawing that is dropped leaves it in its `attempts`.
    Usage(Usage),
    /// The answer is over.
    End {
        /// It ended at a length limit. Then it is not used, even if what is there can be read.
        cut_off: bool,
        /// What the call cost.
        usage: Usage,
    },
}

impl std::fmt::Debug for Piece {
    fn fmt(&self, formatter: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::Call { name } => write!(formatter, "Call({name:?})"),
            Self::Arguments(bytes) => write!(formatter, "Arguments(<{} bytes>)", bytes.len()),
            Self::Usage(usage) => write!(formatter, "Usage({usage:?})"),
            Self::End { cut_off, usage } => write!(formatter, "End({cut_off}, {usage:?})"),
        }
    }
}

impl ModelKit {
    /// Has the model draw one surface, and gives the messages for the page while the model still writes.
    ///
    /// ```ignore
    /// let mut drawing = kit.stream(&model, &mut page, &drawing, &mut attempts);
    /// while let Some(messages) = drawing.next().await? {
    ///     // send them: the page shows them at once
    /// }
    /// ```
    ///
    /// **What goes out early.** A model writes all the components of a screen in one call. The standard gives
    /// the same surface to a `createSurface` with its components and data inside and to one without them that
    /// `updateComponents` and `updateDataModel` follow, so the kit sends the second form: the surface with the
    /// first part that is complete, then each component and each member of its data. On a surface that is up
    /// it is each component and each change to the data. What became complete in one piece of the answer is
    /// one message. Nothing that is half written goes out, wherever a piece ends, and each message has passed
    /// the checks of [`draw`](Self::draw) on `page` before it is given.
    ///
    /// **The answer is still judged as a whole**, when it is over, by the same code as in `draw`. Then:
    ///
    /// | The whole answer | The page |
    /// |---|---|
    /// | Is valid | Has it already. If the parts did not add up to it, it gets the difference |
    /// | Is refused, and a repair is valid | Keeps what it shows while the model writes again, and then gets the difference to the repaired screen. A repair is not sent in parts |
    /// | Is refused, repairs included, or the provider fails | Is taken back to where it was before the drawing, and then the error is returned. A new surface is deleted |
    ///
    /// The difference keeps the surface when the judged screen has every component that is shown. Else the
    /// surface is deleted and created again in one go. It returns its data then if it did before.
    ///
    /// **`page` is what the page was sent.** Every message is recorded there before it is given out. So when
    /// the drawing is dropped at any point, because the person left or the run was stopped, `page` holds no
    /// more and no less than what was given, the request to the model ends with it, and `attempts` has the
    /// open call as [`Outcome::Unfinished`] with what was known of its cost.
    ///
    /// **Nothing on a surface may be used while it is drawn**, and nothing after a drawing that was dropped:
    /// the label of a button may be the new one while its action is still the old one. Withdraw what the
    /// surface offers before the first message goes out, and record it again only after the last one. With
    /// the feature `agui`, `PageSurfaces::add` and `written` do both.
    #[must_use = "nothing is asked until `next` is called"]
    pub fn stream<'a, P: StreamingProvider>(
        &'a self,
        provider: &'a P,
        page: &'a mut Validator,
        drawing: &'a Drawing,
        attempts: &'a mut Vec<Attempt>,
    ) -> Stream<'a, P> {
        let start = Start::new(self, page, drawing);
        let asked = drawing.conversation.iter();
        let mut conversation: Vec<Message> =
            asked.map(|message| message.taken_by(provider)).collect();
        let (start, state) = match start {
            Ok(start) => {
                conversation.push(Message::User(start.describe()));
                (Some(start), State::New)
            }
            Err(problems) => (None, State::Over(Some(DrawError::Application(problems)))),
        };
        Stream {
            kit: self,
            provider,
            before: page.clone(),
            page,
            drawing,
            attempts,
            first: start.as_ref().and_then(|start| start.first.clone()),
            start,
            asked: conversation.len(),
            conversation,
            state,
        }
    }
}

/// A drawing that is under way. [`ModelKit::stream`] makes it.
pub struct Stream<'a, P: StreamingProvider> {
    kit: &'a ModelKit,
    provider: &'a P,
    page: &'a mut Validator,
    /// The page before the drawing, to go back to.
    before: Validator,
    drawing: &'a Drawing,
    attempts: &'a mut Vec<Attempt>,
    /// `None` when the application's part was refused, and after a call of `next` that was dropped.
    start: Option<Start<'a>>,
    /// The application's data for a surface that is there, until it has gone out.
    first: Option<Value>,
    conversation: Vec<Message>,
    /// How long the conversation is without a report.
    asked: usize,
    state: State<P>,
}

enum State<P: StreamingProvider> {
    New,
    Arriving(Box<Arriving<P::Parts>>),
    /// The answer was refused, and the model is asked again.
    Refused {
        refusal: Refusal,
        reply: Reply,
        repairs: usize,
    },
    /// A call of `next` waits for the model. It is still there at the next call only if that one was dropped.
    Waiting,
    /// What the next call returns: an error once, and then nothing.
    Over(Option<DrawError<P::Error>>),
}

/// An answer that is being read.
struct Arriving<S> {
    parts: S,
    /// The calls so far, each with its name and the text of its arguments.
    calls: Vec<(String, Vec<u8>)>,
    /// How much has arrived, in bytes.
    size: usize,
    reader: Reader,
    /// Whether the surface is on the page: it was there before, or a part of this answer created it.
    created: bool,
    /// Nothing more of this answer goes out before it is judged.
    quiet: bool,
}

impl<P: StreamingProvider> std::fmt::Debug for Stream<'_, P> {
    fn fmt(&self, formatter: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        let mut shown = formatter.debug_struct("Stream");
        shown.field("drawing", self.drawing).finish_non_exhaustive()
    }
}

impl<P: StreamingProvider> Stream<'_, P> {
    /// What the page was sent so far: the `page` of [`ModelKit::stream`].
    #[must_use]
    pub fn page(&self) -> &Validator {
        self.page
    }

    /// The next messages to send, in order, when there are some. `None` when the drawing is over: the page
    /// then shows a whole screen that was judged as one.
    ///
    /// It waits for the model. To drop it there is safe, and ends the request to the model, and the drawing with
    /// it: a call after that takes the page back to where it was, and then gives [`DrawError::Unfinished`]. So
    /// do not race it against a timer. To do something else while the model writes, pin the future of one call
    /// and go on with the same one.
    ///
    /// # Errors
    ///
    /// [`DrawError`], after the messages that took the page back to where it was. `page` is then as before the
    /// drawing. It is returned once.
    pub async fn next(&mut self) -> Result<Option<Vec<Value>>, DrawError<P::Error>> {
        let Some(start) = self.start.take() else {
            return match std::mem::replace(&mut self.state, State::Over(None)) {
                State::Over(error) => error.map_or(Ok(None), Err),
                _ => self.fail(DrawError::Unfinished),
            };
        };
        let next = self.step(&start).await;
        self.start = Some(start);
        next
    }

    async fn step(&mut self, start: &Start<'_>) -> Result<Option<Vec<Value>>, DrawError<P::Error>> {
        let kit = self.kit;
        loop {
            match std::mem::replace(&mut self.state, State::Waiting) {
                State::Over(error) => {
                    self.state = State::Over(None);
                    return error.map_or(Ok(None), Err);
                }
                // `next` answers for a call that was dropped, and comes here with none.
                State::Waiting => return self.fail(DrawError::Unfinished),
                State::New => {
                    let request = ModelRequest {
                        system: &kit.system,
                        tool: kit.tool_for(start),
                        messages: &self.conversation,
                    };
                    self.attempts
                        .push(Attempt::new(Usage::default(), Outcome::Unfinished));
                    let parts = match self.provider.stream(&request).await {
                        Ok(parts) => parts,
                        Err(error) => {
                            self.became(Outcome::NoAnswer);
                            return self.fail(DrawError::Provider(error));
                        }
                    };
                    self.state = State::Arriving(Box::new(Arriving {
                        parts,
                        calls: Vec::new(),
                        size: 0,
                        reader: Reader::new(start.is_new()),
                        created: !start.is_new(),
                        quiet: false,
                    }));
                }
                State::Arriving(mut arriving) => {
                    let piece = match arriving.parts.next().await {
                        Ok(piece) => piece,
                        Err(error) => {
                            drop(arriving);
                            self.became(Outcome::NoAnswer);
                            return self.fail(DrawError::Provider(error));
                        }
                    };
                    // A piece that brings nothing counts as one byte, so an answer of such pieces has an end too.
                    arriving.size += match &piece {
                        Piece::Arguments(bytes) => bytes.len().max(1),
                        Piece::Call { name } => name.len().max(1),
                        Piece::Usage(_) => 1,
                        Piece::End { .. } => 0,
                    };
                    if arriving.size > MAX_ANSWER {
                        // It is not read to its end: a model that never stops would never be judged.
                        drop(arriving);
                        let refusal = Refusal::Unreadable(too_long());
                        self.refused(&refusal);
                        self.state = State::Refused {
                            refusal,
                            reply: Reply::default(),
                            repairs: 0,
                        };
                        continue;
                    }
                    match piece {
                        Piece::Usage(usage) => {
                            self.cost(usage);
                            self.state = State::Arriving(arriving);
                        }
                        Piece::Call { name } => {
                            // An answer is one call. The judge says so of any other.
                            arriving.quiet |= name != TOOL || !arriving.calls.is_empty();
                            arriving.calls.push((name, Vec::new()));
                            self.state = State::Arriving(arriving);
                        }
                        Piece::Arguments(bytes) => {
                            if arriving.calls.is_empty() {
                                // Arguments of no call. The judge says what an answer is.
                                arriving.calls.push((String::new(), Vec::new()));
                                arriving.quiet = true;
                            }
                            let text = arriving.calls.last_mut().map(|(_, text)| text);
                            let text = text.map(|text| {
                                text.extend_from_slice(&bytes);
                                text.as_slice()
                            });
                            let mut found = Vec::new();
                            if !arriving.quiet {
                                let reader = &mut arriving.reader;
                                reader.read(text.unwrap_or_default(), &mut found);
                            }
                            let mut sent = Vec::new();
                            let id = self.drawing.surface_id.as_str();
                            let catalog = kit.catalog().id();
                            let created = &mut arriving.created;
                            let (messages, all) = messages_of(found, id, catalog, created);
                            arriving.quiet |= !all;
                            for mut message in messages {
                                self.send_first(&mut sent);
                                if start.take(self.page, &mut message).is_err() {
                                    arriving.quiet = true;
                                    break;
                                }
                                sent.push(message);
                            }
                            arriving.quiet |= arriving.reader.is_unsure();
                            self.state = State::Arriving(arriving);
                            if !sent.is_empty() {
                                return Ok(Some(sent));
                            }
                        }
                        Piece::End { cut_off, usage } => {
                            self.cost(usage);
                            let Arriving { calls, .. } = *arriving;
                            let (reply, judged) = match reply_of(calls, cut_off, usage) {
                                Ok(reply) => {
                                    let judged = start.judge(&reply);
                                    (reply, judged.map(|(_, after)| after))
                                }
                                Err(says) => (Reply::default(), Err(Refusal::Unreadable(says))),
                            };
                            match judged {
                                Ok(after) => return self.finish(start, after),
                                Err(refusal) => {
                                    self.refused(&refusal);
                                    self.state = State::Refused {
                                        refusal,
                                        reply,
                                        repairs: 0,
                                    };
                                }
                            }
                        }
                    }
                }
                State::Refused {
                    refusal,
                    reply,
                    repairs,
                } => {
                    if repairs == MAX_REPAIRS {
                        return self.fail(DrawError::Refused(match refusal {
                            Refusal::Unreadable(_) => Vec::new(),
                            Refusal::Refused { problems, .. } => problems,
                        }));
                    }
                    // Only the last answer goes back, as in `draw`.
                    self.conversation.truncate(self.asked);
                    let quoted = quote(&reply);
                    let says = report(&refusal, quoted.as_deref(), &kit.instructions());
                    self.conversation.push(Message::User(says));
                    let request = ModelRequest {
                        system: &kit.system,
                        tool: kit.tool_for(start),
                        messages: &self.conversation,
                    };
                    self.attempts
                        .push(Attempt::new(Usage::default(), Outcome::Unfinished));
                    let reply = match self.provider.answer(&request).await {
                        Ok(reply) => reply,
                        Err(error) => {
                            self.became(Outcome::NoAnswer);
                            return self.fail(DrawError::Provider(error));
                        }
                    };
                    self.cost(reply.usage);
                    match start.judge(&reply) {
                        Ok((_, after)) => return self.finish(start, after),
                        Err(refusal) => {
                            self.refused(&refusal);
                            self.state = State::Refused {
                                refusal,
                                reply,
                                repairs: repairs + 1,
                            };
                        }
                    }
                }
            }
        }
    }

    /// What became of the call that is open.
    fn became(&mut self, outcome: Outcome) {
        if let Some(attempt) = self.attempts.last_mut() {
            attempt.outcome = outcome;
        }
    }

    fn refused(&mut self, refusal: &Refusal) {
        if let Some(attempt) = self.attempts.last_mut() {
            attempt.refused(refusal);
        }
    }

    fn cost(&mut self, usage: Usage) {
        if let Some(attempt) = self.attempts.last_mut() {
            attempt.usage = usage;
        }
    }

    /// The application's data goes out with the first thing that does.
    fn send_first(&mut self, sent: &mut Vec<Value>) {
        // It passed when the drawing began, on a copy of this page.
        let first = self.first.take();
        sent.extend(first.filter(|first| self.page.check(first).is_ok()));
    }

    /// Takes the page to the screen that was judged.
    fn finish(
        &mut self,
        start: &Start<'_>,
        after: Validator,
    ) -> Result<Option<Vec<Value>>, DrawError<P::Error>> {
        if let Some(attempt) = self.attempts.last_mut() {
            attempt.outcome = Outcome::Valid;
            attempt.without_data = start.without_data(&after);
        }
        let drawing = self.drawing;
        let id = drawing.surface_id.as_str();
        let mut sent = Vec::new();
        self.send_first(&mut sent);
        let (more, settled) = settle(self.page, id, after.surface(id));
        sent.extend(more);
        let error = settled.err().map(DrawError::Refused);
        if error.is_none() {
            // It holds the same, and is the validator that `draw` leaves.
            *self.page = after;
        }
        self.end(sent, error)
    }

    /// Takes the page back to where it was, and then gives the error.
    fn fail(
        &mut self,
        error: DrawError<P::Error>,
    ) -> Result<Option<Vec<Value>>, DrawError<P::Error>> {
        let drawing = self.drawing;
        let id = drawing.surface_id.as_str();
        let before = self.before.surface(id);
        let (sent, _) = settle(self.page, id, before);
        if same(self.page.surface(id), before) {
            *self.page = self.before.clone();
        }
        self.end(sent, Some(error))
    }

    /// Gives the last messages, if there are any, and then the error, if there is one.
    fn end(
        &mut self,
        sent: Vec<Value>,
        error: Option<DrawError<P::Error>>,
    ) -> Result<Option<Vec<Value>>, DrawError<P::Error>> {
        let (now, later) = if sent.is_empty() {
            (error.map_or(Ok(None), Err), None)
        } else {
            (Ok(Some(sent)), error)
        };
        self.state = State::Over(later);
        now
    }
}

/// The answer as `draw` gets one, or why it cannot be read.
fn reply_of(calls: Vec<(String, Vec<u8>)>, cut_off: bool, usage: Usage) -> Result<Reply, String> {
    let call = |(name, text)| {
        let arguments = String::from_utf8(text).ok()?;
        Some(ToolCall { name, arguments })
    };
    let calls: Option<Vec<ToolCall>> = calls.into_iter().map(call).collect();
    let calls = calls.ok_or("It is not valid JSON: the text is not UTF-8.\n")?;
    Ok(Reply {
        calls,
        cut_off,
        usage,
    })
}

/// The messages for what became complete in one piece, as far as one message can say it, and whether that is
/// all of it. The first part of a surface that is not there yet creates it.
fn messages_of(
    found: Vec<Found>,
    id: &str,
    catalog: &str,
    created: &mut bool,
) -> (Vec<Value>, bool) {
    let mut messages: Vec<Value> = Vec::new();
    for part in found {
        if !*created {
            let body = json!({ "surfaceId": id, "catalogId": catalog });
            messages.push(message("createSurface", body));
            *created = true;
        }
        let last = messages.last_mut();
        match part {
            Found::Component(component) => {
                let body =
                    last.and_then(|last| body_of(last, &["createSurface", "updateComponents"]));
                let list = body.map(|body| body.entry(COMPONENTS).or_insert_with(|| json!([])));
                if let Some(Value::Array(list)) = list {
                    list.push(component);
                } else {
                    let body = json!({ "surfaceId": id, COMPONENTS: [component] });
                    messages.push(message("updateComponents", body));
                }
            }
            Found::Member { name, value } => {
                let body = last.and_then(|last| body_of(last, &["createSurface"]));
                let data = body.map(|body| body.entry(DATA_MODEL).or_insert_with(|| json!({})));
                if let Some(Value::Object(data)) = data {
                    data.insert(name, value);
                } else {
                    let path = join("", &name);
                    let body = json!({ "surfaceId": id, "path": path, "value": value });
                    messages.push(message("updateDataModel", body));
                }
            }
            Found::Update(update) => match update_of(id, &update) {
                Ok(update) => messages.push(update),
                Err(_) => return (messages, false),
            },
        }
    }
    (messages, true)
}

fn body_of<'a>(message: &'a mut Value, kinds: &[&str]) -> Option<&'a mut Map<String, Value>> {
    let message = message.as_object_mut()?;
    let kind = kinds.iter().find(|kind| message.contains_key(**kind))?;
    message.get_mut(*kind)?.as_object_mut()
}
