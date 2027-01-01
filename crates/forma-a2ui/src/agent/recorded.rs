//! A provider that answers from a list, for tests that run without a key and without a network.

use std::collections::VecDeque;
use std::fmt;
use std::sync::{Mutex, PoisonError};

use super::model::{Message, ModelRequest, Provider, Reply};
use super::stream::{Piece, ReplyParts, StreamingProvider};
use super::tool::ToolDefinition;

/// Gives its replies in order and keeps what it was asked.
///
/// ```
/// use forma_a2ui::agent::{Recorded, Reply, ToolCall, Usage};
///
/// let model = Recorded::new([Reply {
///     calls: vec![ToolCall { name: "draw_surface".into(), arguments: r#"{"components": [{"id": "root", "component": "Text", "text": "Hello"}]}"#.into() }],
///     cut_off: false,
///     usage: Usage::new(Some(1_200), Some(300)),
/// }]);
/// ```
#[derive(Debug, Default)]
pub struct Recorded(Mutex<State>);

#[derive(Debug, Default)]
struct State {
    replies: VecDeque<Reply>,
    asked: Vec<Asked>,
    /// How many bytes of the arguments a piece of a stream holds. 0 is all of them.
    piece: usize,
}

/// One request a [`Recorded`] model was sent.
#[derive(Clone)]
#[non_exhaustive]
pub struct Asked {
    /// The text in the system role.
    pub system: String,
    /// The tool that was offered: the form for a new surface, or the one for a surface that is up.
    pub tool: ToolDefinition,
    /// The conversation.
    pub messages: Vec<Message>,
}

impl fmt::Debug for Asked {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(formatter, "Asked({:?})", self.messages)
    }
}

/// A [`Recorded`] model was asked once more than it has replies.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
#[non_exhaustive]
pub struct NothingRecorded;

impl fmt::Display for NothingRecorded {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        formatter.write_str("no reply is left in the recording")
    }
}

impl std::error::Error for NothingRecorded {}

impl Recorded {
    /// A model that gives these replies, one for each request.
    #[must_use]
    pub fn new(replies: impl IntoIterator<Item = Reply>) -> Self {
        Self(Mutex::new(State {
            replies: replies.into_iter().collect(),
            asked: Vec::new(),
            piece: 0,
        }))
    }

    /// Gives the arguments of a reply in pieces of this many bytes when it is asked for a stream. Without it
    /// they come in one piece.
    ///
    /// ```
    /// use forma_a2ui::agent::Recorded;
    ///
    /// // Seven bytes cut most of a screen in the middle of a name, a text or a number.
    /// let model = Recorded::new([]).in_pieces_of(7);
    /// ```
    #[must_use]
    pub fn in_pieces_of(self, bytes: usize) -> Self {
        let mut state = self.0.into_inner().unwrap_or_else(PoisonError::into_inner);
        state.piece = bytes;
        Self(Mutex::new(state))
    }

    /// Every request so far.
    #[must_use]
    pub fn asked(&self) -> Vec<Asked> {
        let state = self.0.lock().unwrap_or_else(PoisonError::into_inner);
        state.asked.clone()
    }
}

impl Recorded {
    /// The next reply, and how large a piece of it is.
    fn reply(&self, request: &ModelRequest<'_>) -> Result<(Reply, usize), NothingRecorded> {
        let mut state = self.0.lock().unwrap_or_else(PoisonError::into_inner);
        state.asked.push(Asked {
            system: request.system.to_owned(),
            tool: request.tool.clone(),
            messages: request.messages.to_vec(),
        });
        let reply = state.replies.pop_front().ok_or(NothingRecorded)?;
        Ok((reply, state.piece))
    }
}

impl Provider for Recorded {
    type Error = NothingRecorded;

    async fn answer(&self, request: &ModelRequest<'_>) -> Result<Reply, NothingRecorded> {
        self.reply(request).map(|(reply, _)| reply)
    }
}

/// A recorded reply as a stream gives it.
#[derive(Debug)]
pub struct RecordedParts(VecDeque<Piece>);

impl StreamingProvider for Recorded {
    type Parts = RecordedParts;

    async fn stream(&self, request: &ModelRequest<'_>) -> Result<RecordedParts, NothingRecorded> {
        let (reply, piece) = self.reply(request)?;
        let mut pieces = VecDeque::new();
        for call in reply.calls {
            pieces.push_back(Piece::Call { name: call.name });
            let text = call.arguments.into_bytes();
            let size = if piece == 0 { text.len().max(1) } else { piece };
            let cut = text
                .chunks(size)
                .map(|bytes| Piece::Arguments(bytes.to_vec()));
            pieces.extend(cut);
        }
        pieces.push_back(Piece::End {
            cut_off: reply.cut_off,
            usage: reply.usage,
        });
        Ok(RecordedParts(pieces))
    }
}

impl ReplyParts for RecordedParts {
    type Error = NothingRecorded;

    async fn next(&mut self) -> Result<Piece, NothingRecorded> {
        self.0.pop_front().ok_or(NothingRecorded)
    }
}
