//! What goes to a model and what comes back, in no provider's words.
//!
//! No `Debug` here shows text: a prompt holds what a person typed, and a debug line ends up in a log.

use std::fmt;
use std::future::Future;

use serde_json::Value;

use super::tool::ToolDefinition;
use super::usage::Usage;

/// Calls a model. The application writes this for the provider it uses.
///
/// ```
/// use forma_a2ui::agent::{ModelRequest, Provider, Reply, ToolCall, Usage};
/// # struct Client;
/// # struct Answer { calls: Vec<(String, String)>, stopped_by_length: bool, tokens: (u64, u64) }
/// # impl Client { async fn post(&self, _: &str, _: &ModelRequest<'_>) -> Result<Answer, std::io::Error> { Err(std::io::ErrorKind::Other.into()) } }
///
/// struct MyModel { client: Client }
///
/// impl Provider for MyModel {
///     type Error = std::io::Error;
///
///     async fn answer(&self, request: &ModelRequest<'_>) -> Result<Reply, Self::Error> {
///         // `request.system` goes in the system role and `request.messages` never do. Offer
///         // `request.tool` and, if the provider can, require a call of it.
///         let answer = self.client.post("…", request).await?;
///         Ok(Reply {
///             calls: answer.calls.into_iter().map(|(name, arguments)| ToolCall { name, arguments }).collect(),
///             cut_off: answer.stopped_by_length,
///             usage: Usage::new(Some(answer.tokens.0), Some(answer.tokens.1)),
///         })
///     }
/// }
/// ```
pub trait Provider {
    /// Why a call failed. It reaches the caller of [`ModelKit::draw`](super::ModelKit::draw) and no text of the kit.
    type Error;

    /// Sends one request and gives the whole answer. Time limits and retries of a dropped connection
    /// are the application's. A repair is not a retry: the kit asks for it itself.
    fn answer(
        &self,
        request: &ModelRequest<'_>,
    ) -> impl Future<Output = Result<Reply, Self::Error>> + Send;

    /// Whether the model takes a part of this `type` in a tool result. The kit leaves the others out.
    fn takes(&self, part_type: &str) -> bool {
        part_type == "text"
    }
}

/// One request to a model.
#[derive(Clone, Copy)]
#[non_exhaustive]
pub struct ModelRequest<'a> {
    /// The text for the system role: the kit's rules, the catalog's instructions and what the
    /// application added in its code. The same for every request of a kit, so it can be cached.
    pub system: &'a str,
    /// The one tool to offer.
    pub tool: &'a ToolDefinition,
    /// The conversation. Two messages of one role may follow each other. Join them for a provider
    /// that wants the roles to take turns.
    pub messages: &'a [Message],
}

/// A message of the conversation. There is none for the system role: what a person, a page or a tool
/// wrote cannot be an instruction.
#[derive(Clone, PartialEq)]
pub enum Message {
    /// The person's words, an action of theirs, or anything else that came from a page.
    User(String),
    /// What the model said before.
    Assistant(String),
    /// A tool the model called before.
    ToolCall {
        /// The id its result refers to.
        id: String,
        /// The tool.
        name: String,
        /// The arguments, as JSON text.
        arguments: String,
    },
    /// What a tool gave back.
    ToolResult {
        /// The id of the call.
        call_id: String,
        /// The result.
        content: Content,
    },
}

/// The content of a tool result.
#[derive(Clone, PartialEq)]
pub enum Content {
    /// Text.
    Text(String),
    /// Content parts as AG-UI writes them, each with its `type`. A [`Provider`] sees only parts of the
    /// types it takes, and sees parts at all only when one of them is no text.
    Parts(Vec<Value>),
}

impl Content {
    /// The content without the parts the model cannot take. A call has to be answered, so when nothing
    /// is left it is the empty text.
    fn taken_by<P: Provider>(&self, provider: &P) -> Self {
        let Self::Parts(parts) = self else {
            return self.clone();
        };
        let kind = |part: &Value| {
            part.get("type")
                .and_then(Value::as_str)
                .unwrap_or_default()
                .to_owned()
        };
        let taken: Vec<&Value> = parts
            .iter()
            .filter(|part| provider.takes(&kind(part)))
            .collect();
        let texts = taken.iter().map(|part| {
            let text = part.get("text").and_then(Value::as_str);
            text.filter(|_| kind(part) == "text")
        });
        match texts.collect::<Option<String>>() {
            Some(text) => Self::Text(text),
            None => Self::Parts(taken.into_iter().cloned().collect()),
        }
    }
}

impl Message {
    pub(super) fn taken_by<P: Provider>(&self, provider: &P) -> Self {
        match self {
            Self::ToolResult { call_id, content } => Self::ToolResult {
                call_id: call_id.clone(),
                content: content.taken_by(provider),
            },
            message => message.clone(),
        }
    }
}

/// What a model answered.
#[derive(Clone, Default)]
pub struct Reply {
    /// Its tool calls, in order. Text beside them is the application's to use or to leave.
    pub calls: Vec<ToolCall>,
    /// The answer ended at a length limit. Then it is not used, even if what is there can be read.
    pub cut_off: bool,
    /// What the call cost.
    pub usage: Usage,
}

/// A tool call as the model wrote it.
#[derive(Clone, PartialEq, Eq)]
pub struct ToolCall {
    /// The tool it names.
    pub name: String,
    /// The arguments, as JSON text. Where a provider's library gives a value, write it with `to_string`.
    pub arguments: String,
}

/// Stands for a text in a `Debug`.
struct Hidden(usize);

impl fmt::Debug for Hidden {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(formatter, "<{} bytes>", self.0)
    }
}

impl fmt::Debug for ModelRequest<'_> {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        let mut shown = formatter.debug_struct("ModelRequest");
        shown.field("system", &Hidden(self.system.len()));
        shown.field("messages", &self.messages).finish()
    }
}

impl fmt::Debug for Message {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::User(text) => write!(formatter, "User({:?})", Hidden(text.len())),
            Self::Assistant(text) => write!(formatter, "Assistant({:?})", Hidden(text.len())),
            Self::ToolCall { arguments, .. } => {
                write!(formatter, "ToolCall({:?})", Hidden(arguments.len()))
            }
            Self::ToolResult { content, .. } => write!(formatter, "ToolResult({content:?})"),
        }
    }
}

impl fmt::Debug for Content {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::Text(text) => Hidden(text.len()).fmt(formatter),
            Self::Parts(parts) => write!(formatter, "<{} parts>", parts.len()),
        }
    }
}

impl fmt::Debug for Reply {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        let mut shown = formatter.debug_struct("Reply");
        shown.field("calls", &self.calls);
        shown.field("cut_off", &self.cut_off);
        shown.field("usage", &self.usage).finish()
    }
}

impl fmt::Debug for ToolCall {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(formatter, "ToolCall({:?})", Hidden(self.arguments.len()))
    }
}
