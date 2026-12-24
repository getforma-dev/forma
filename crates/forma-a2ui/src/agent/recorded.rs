//! A provider that answers from a list, for tests that run without a key and without a network.

use std::collections::VecDeque;
use std::fmt;
use std::sync::{Mutex, PoisonError};

use super::model::{Message, ModelRequest, Provider, Reply};

/// Gives its replies in order and keeps what it was asked.
///
/// ```
/// use forma_a2ui::agent::{Recorded, Reply, ToolCall, Usage};
///
/// let model = Recorded::new([Reply {
///     calls: vec![ToolCall { name: "draw_surface".into(), arguments: r#"{"messages": []}"#.into() }],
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
}

/// One request a [`Recorded`] model was sent.
#[derive(Clone)]
#[non_exhaustive]
pub struct Asked {
    /// The text in the system role.
    pub system: String,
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
        }))
    }

    /// Every request so far.
    #[must_use]
    pub fn asked(&self) -> Vec<Asked> {
        let state = self.0.lock().unwrap_or_else(PoisonError::into_inner);
        state.asked.clone()
    }
}

impl Provider for Recorded {
    type Error = NothingRecorded;

    async fn answer(&self, request: &ModelRequest<'_>) -> Result<Reply, NothingRecorded> {
        let mut state = self.0.lock().unwrap_or_else(PoisonError::into_inner);
        state.asked.push(Asked {
            system: request.system.to_owned(),
            messages: request.messages.to_vec(),
        });
        state.replies.pop_front().ok_or(NothingRecorded)
    }
}
