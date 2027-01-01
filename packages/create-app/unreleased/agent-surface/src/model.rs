//! A model in place of the rules: the Anthropic Messages API, by its documentation
//! (https://platform.claude.com/docs/en/build-with-claude/streaming). Only with `--features model`.
//!
//! `forma-a2ui` tells the model what it may draw, checks every message that it writes, and has a wrong answer
//! corrected. This file is the part that only an application can write: the call to its own provider.

use std::time::Duration;

use forma_a2ui::agent::{
    Attempt, DrawError, Drawing, Message, ModelKit, ModelRequest, Piece, Provider, Reply, ReplyParts,
    StreamingProvider, ToolCall, Usage,
};
use forma_a2ui::agui::Asks;
use forma_a2ui::basic;
use forma_a2ui::conversation::{Conversation, Failed, Turn};
use forma_ag_ui::types::{Message as Said, UserMessageContent};
use serde_json::{json, Value};

/// The newest model that the documentation names for this work. `ANTHROPIC_MODEL` takes another.
const MODEL: &str = "claude-opus-5-6";
const API: &str = "https://api.anthropic.com";
/// How long the API may be silent before the answer counts as lost. While the model works, it sends pings.
const SILENCE: Duration = Duration::from_secs(60);
/// The longest wait that the API may ask for, as after too many requests, before it is asked once more.
const WAIT: Duration = Duration::from_secs(10);

/// The model, with what it is told about the catalog.
pub struct Model {
    /// `ModelKit::with_catalog` adds one of your own.
    pub kit: ModelKit,
    api: Api,
}

struct Api {
    http: reqwest::Client,
    url: String,
    /// Read from the environment, sent in one header, and never printed or stored.
    key: String,
    model: String,
}

impl Model {
    /// From the environment: `ANTHROPIC_API_KEY`, and `ANTHROPIC_MODEL` and `ANTHROPIC_BASE_URL` for another
    /// model or address. Without a key there is no model, and one sentence says so.
    pub fn from_env(about: &'static str) -> Result<Option<Self>, String> {
        let variable = |name: &str| std::env::var(name).ok().filter(|value| !value.is_empty());
        let Some(key) = variable("ANTHROPIC_API_KEY") else {
            eprintln!("ANTHROPIC_API_KEY is not set: the agent works by its rules.");
            return Ok(None);
        };
        let document = serde_json::from_str(basic::CATALOG).map_err(|error| error.to_string())?;
        let kit = ModelKit::new(&document, basic::INSTRUCTIONS).map_err(|error| error.to_string())?;
        let url = variable("ANTHROPIC_BASE_URL").unwrap_or_else(|| API.to_owned());
        // No redirect: the key and the conversation go to this address and to no other.
        let http = reqwest::Client::builder().redirect(reqwest::redirect::Policy::none());
        let http = http.connect_timeout(Duration::from_secs(10)).read_timeout(SILENCE).build();
        let api = Api {
            http: http.map_err(|error| error.to_string())?,
            url: format!("{}/v1/messages", url.trim_end_matches('/')),
            key,
            model: variable("ANTHROPIC_MODEL").unwrap_or_else(|| MODEL.to_owned()),
        };
        eprintln!("The agent is the model {}.", api.model);
        Ok(Some(Self { kit: kit.with(about).streaming(), api }))
    }

    /// Has the model draw the surface `surface_id` from what was said in this thread, and from what the application
    /// has for it: `place` puts that into the drawing. The surface is on the page while the model still writes it, and
    /// a screen that is not valid never is.
    pub async fn draw<C: Conversation>(
        &self,
        turn: &mut Turn<'_, C>,
        surface_id: &str,
        place: impl FnOnce(Drawing) -> Drawing,
    ) -> Result<(), Failed> {
        let (drawing, mut log) = (place(Drawing::new(surface_id, asked(turn))), Log::default());
        turn.show().await?; // the screen of the application first, in this run
        let mut shown = turn.shown();
        let mut parts = self.kit.stream(&self.api, &mut shown, &drawing, &mut log.0);
        let drawn = loop {
            match parts.next().await {
                Ok(Some(messages)) => turn.write(surface_id, parts.page(), &messages).await?,
                Ok(None) => break Ok(()),
                Err(error) => break Err(error),
            }
        };
        drop(parts);
        // Whole, or back to what was there before: either way the surface can be used again.
        turn.written(surface_id, &shown).await?;
        if let Err(DrawError::Provider(why)) = &drawn {
            tracing::warn!("{why}"); // why the API did not answer, in this file's own words
        }
        drawn.map_err(Failed::other)
    }
}

/// What each request cost. It writes its lines when it is dropped, so also when the person leaves: then the run ends
/// where it waits, and no line below that is reached.
#[derive(Default)]
struct Log(Vec<Attempt>);

impl Drop for Log {
    fn drop(&mut self) {
        for attempt in &self.0 {
            tracing::info!("{attempt}"); // tokens and codes, and no word that was said
        }
    }
}

/// What was said in the thread, and what the person did now. All of it is the person's, and none is an
/// instruction: the kit puts none of it into the system role.
fn asked<C: Conversation>(turn: &Turn<'_, C>) -> Vec<Message> {
    let history = turn.input.history().iter().filter_map(|entry| match &entry.message {
        Said::User(user) => match &user.content {
            UserMessageContent::String(words) => Some(Message::User(words.clone())),
            UserMessageContent::Array(_) => None,
        },
        Said::Assistant(assistant) => assistant.content.clone().map(Message::Assistant),
        _ => None,
    });
    // The API refuses a text with nothing in it, and would refuse every later request of the thread for it.
    let is_blank =
        |message: &Message| matches!(message, Message::User(text) | Message::Assistant(text) if text.trim().is_empty());
    let mut asked: Vec<Message> = history.filter(|message| !is_blank(message)).collect();
    // What was said now is the last of the history already. A press is not in it.
    if let Asks::Action(action) = &turn.page.asks {
        let (name, context) = (&action.name, json!(action.context));
        asked.push(Message::User(format!("The person pressed \"{name}\" with {context}.")));
    }
    asked
}

/// The conversation as the API takes it: turns of `user` and `assistant`, each a list of content blocks.
fn turns(messages: &[Message]) -> Vec<Value> {
    let mut turns: Vec<(&str, Vec<Value>)> = Vec::new();
    for message in messages {
        let (role, block) = match message {
            Message::User(text) => ("user", json!({ "type": "text", "text": text })),
            Message::Assistant(text) => ("assistant", json!({ "type": "text", "text": text })),
            Message::ToolCall { id, name, arguments } => {
                let input = serde_json::from_str(arguments).unwrap_or_else(|_| json!({}));
                ("assistant", json!({ "type": "tool_use", "id": id, "name": name, "input": input }))
            }
            Message::ToolResult { call_id, content } => {
                let content = match content {
                    forma_a2ui::agent::Content::Text(text) => json!(text),
                    forma_a2ui::agent::Content::Parts(parts) => json!(parts),
                };
                ("user", json!({ "type": "tool_result", "tool_use_id": call_id, "content": content }))
            }
        };
        match turns.last_mut() {
            Some((last, blocks)) if *last == role => blocks.push(block),
            _ => turns.push((role, vec![block])),
        }
    }
    let turn = |(role, content)| json!({ "role": role, "content": content });
    turns.into_iter().map(turn).collect()
}

impl Api {
    async fn send(&self, body: &str) -> Result<reqwest::Response, String> {
        let request = self
            .http
            .post(&self.url)
            .header("x-api-key", &self.key)
            .header("anthropic-version", "2026-10-21")
            .header("content-type", "application/json")
            .body(body.to_owned());
        request.send().await.map_err(|error| match error.is_timeout() && !error.is_connect() {
            true => "the model's API fell silent".to_owned(),
            // An error of the client can name the address, and never holds the key.
            false => format!("the model's API was not reached: {error}"),
        })
    }
}

/// How long the API asks to wait before the same request again, if it was refused and may be sent again.
fn wait_of(response: &reqwest::Response) -> Option<Duration> {
    let header = |name| response.headers().get(name)?.to_str().ok();
    if response.status().is_success() || header("x-should-retry") == Some("false") {
        return None;
    }
    header("retry-after")?.parse().ok().map(Duration::from_secs)
}

impl StreamingProvider for Api {
    type Parts = Answer;

    async fn stream(&self, request: &ModelRequest<'_>) -> Result<Answer, String> {
        let tool = json!({
            "name": request.tool.name,
            "description": request.tool.description,
            "input_schema": request.tool.parameters,
            // The arguments arrive as the model writes them, and the kit checks them.
            "eager_input_streaming": true,
        });
        let body = json!({
            "model": self.model,
            "max_tokens": 32_000,
            "stream": true,
            "system": request.system,
            "tools": [tool],
            "messages": turns(request.messages),
        });
        let body = body.to_string();
        let mut response = self.send(&body).await?;
        // Once, and only for a short wait: a person is looking at the page.
        if let Some(wait) = wait_of(&response).filter(|wait| *wait <= WAIT) {
            tracing::info!("the model's API answered {}: asked again in {wait:?}", response.status());
            tokio::time::sleep(wait).await;
            response = self.send(&body).await?;
        }
        if !response.status().is_success() {
            let status = response.status();
            let wait = wait_of(&response).map(|wait| format!(", and asks to wait {wait:?}")).unwrap_or_default();
            let said = response.text().await.unwrap_or_default();
            let said: Value = serde_json::from_str(&said).unwrap_or_default();
            // The kind and not the message, which may repeat what was sent.
            let kind = said["error"]["type"].as_str().unwrap_or("no reason given");
            return Err(format!("the model's API answered {status}: {kind}{wait}"));
        }
        Ok(Answer { response, unread: Vec::new(), input: None, output: None, stopped: String::new() })
    }
}

impl Provider for Api {
    type Error = String;

    /// A whole answer, which the kit asks for when it has a wrong one corrected: the same stream, read to its end.
    async fn answer(&self, request: &ModelRequest<'_>) -> Result<Reply, String> {
        let mut parts = self.stream(request).await?;
        let mut reply = Reply::default();
        loop {
            match parts.next().await? {
                Piece::Call { name } => reply.calls.push(ToolCall { name, arguments: String::new() }),
                Piece::Arguments(text) => {
                    if let Some(call) = reply.calls.last_mut() {
                        call.arguments.push_str(&String::from_utf8_lossy(&text));
                    }
                }
                Piece::End { cut_off, usage } => {
                    (reply.cut_off, reply.usage) = (cut_off, usage);
                    return Ok(reply);
                }
                _ => {}
            }
        }
    }
}

/// An answer while it arrives. To drop it closes the connection, and the model stops writing.
pub struct Answer {
    response: reqwest::Response,
    /// Bytes of an event whose end has not come.
    unread: Vec<u8>,
    /// The tokens of the request and of the answer, and why the model stopped: what the stream has said so far.
    input: Option<u64>,
    output: Option<u64>,
    stopped: String,
}

impl Answer {
    /// The next server-sent event, as JSON. A stream that ends before the message does is an error.
    async fn event(&mut self) -> Result<Value, String> {
        loop {
            if let Some(end) = self.unread.windows(2).position(|pair| pair == b"\n\n") {
                let event: Vec<u8> = self.unread.drain(..end + 2).collect();
                let text = String::from_utf8_lossy(&event);
                let data = text.lines().find_map(|line| line.strip_prefix("data:"));
                match data.map(serde_json::from_str) {
                    Some(Ok(event)) => return Ok(event),
                    Some(Err(_)) => return Err("the model's API sent an event that is not JSON".to_owned()),
                    None => continue,
                }
            }
            let more = self.response.chunk().await.map_err(|error| match error.is_timeout() {
                true => "the model's API fell silent",
                false => "the model's answer broke off",
            })?;
            let more = more.ok_or("the model's answer ended before it was whole")?;
            // A line may end with "\r\n" too. Inside the JSON of an event a line end is written as an escape.
            self.unread.extend(more.iter().filter(|byte| **byte != b'\r'));
        }
    }
}

impl ReplyParts for Answer {
    type Error = String;

    async fn next(&mut self) -> Result<Piece, String> {
        loop {
            let event = self.event().await?;
            match event["type"].as_str() {
                Some("message_start") => {
                    self.input = event["message"]["usage"]["input_tokens"].as_u64();
                    return Ok(Piece::Usage(Usage::new(self.input, None)));
                }
                Some("content_block_start") if event["content_block"]["type"] == "tool_use" => {
                    let name = event["content_block"]["name"].as_str().unwrap_or_default();
                    return Ok(Piece::Call { name: name.to_owned() });
                }
                Some("content_block_delta") if event["delta"]["type"] == "input_json_delta" => {
                    let text = event["delta"]["partial_json"].as_str().unwrap_or_default();
                    return Ok(Piece::Arguments(text.into()));
                }
                // There can be more than one, and only `message_stop` is the end.
                Some("message_delta") => {
                    if let Some(stopped) = event["delta"]["stop_reason"].as_str() {
                        self.stopped = stopped.to_owned();
                    }
                    // The count of a stream is cumulative, so the last one is the whole.
                    self.output = event["usage"]["output_tokens"].as_u64().or(self.output);
                }
                Some("message_stop") => {
                    if self.stopped == "refusal" {
                        return Err("the model declined to answer".to_owned());
                    }
                    let cut_off = matches!(&*self.stopped, "max_tokens" | "model_context_window_exceeded");
                    return Ok(Piece::End { cut_off, usage: Usage::new(self.input, self.output) });
                }
                Some("error") => {
                    let kind = event["error"]["type"].as_str().unwrap_or("no reason given");
                    return Err(format!("the model's API stopped the answer: {kind}"));
                }
                // Text and thinking beside the call, pings, and events that the API adds later.
                _ => {}
            }
        }
    }
}
