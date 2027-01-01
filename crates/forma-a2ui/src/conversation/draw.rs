//! A model draws in one call: what it is asked, and the screen that it writes while the run is open. With the
//! feature `agent`.

use std::fmt;

use forma_ag_ui::types::{ContentPart, Message as Said, UserMessageContent};

use super::{Conversation, Failed, Turn};
use crate::agent::{Attempt, DrawError, Drawing, Message, ModelKit, StreamingProvider};

/// The requests of one drawing. Each is told to [`Conversation::attempted`] when the drawing is over, and also when
/// it is dropped with the run: no line below the drawing is reached then.
struct Attempts<'a, C: Conversation>(&'a C, Vec<Attempt>);

impl<C: Conversation> Drop for Attempts<'_, C> {
    fn drop(&mut self) {
        for attempt in &self.1 {
            self.0.attempted(attempt);
        }
    }
}

impl<C: Conversation> Turn<'_, C> {
    /// What a model is asked, for a [`Drawing`]: the sentences of the person and of the agent in this thread, in
    /// their order, and then what this request brings. The thread has everything that [`say`](Self::say) said
    /// before, so the model reads that too. Calls of tools, their results, and pictures and files are left out.
    ///
    /// **A press is one sentence more, and it tells what the model wrote and what the person typed. Everything
    /// else that the press brings is named, and not told**:
    ///
    /// ```text
    /// The person pressed "watered" with {"how":"today"}. It also brought "name", from the application's data, which you are not shown.
    /// ```
    ///
    /// | The press was on | An entry of its context is told when |
    /// |---|---|
    /// | A surface that [`write`](Self::write) wrote, as [`draw`](Self::draw) does | It reads nothing under `/app`: it is written out, or bound to data that the model wrote or that a person typed into a field. An entry that reads `/app` in any way is named: by a path, from a row of a list that is there, in the arguments of a call, in a text with `${…}`, or as a whole object above it |
    /// | A surface of your own screen | It is bound, and nothing else, to a member of the data where the screen wrote nothing or an empty text, or what the page returned from there: then what comes back was typed into a field. What you wrote out, or bound to anything that you placed, is named. So is everything on a page that does not have the screen as the thread left it |
    ///
    /// What cannot be told apart is not told. It is decided when the request is taken, from what the thread kept of
    /// the surface, so it holds after a restart too. A value that is told is bounded as the shape of your data is
    /// (16,384 bytes together), and nothing of the sentence ends its line.
    ///
    /// **A surface that you write yourself with [`write`](Self::write) is taken for a model's**: place your records
    /// under `/app` there, as [`Drawing::with_data`] does, or a press tells them.
    ///
    /// Whoever wants to tell the model more pushes a [`Message::User`] of their own.
    ///
    /// The list is empty when this request brings neither words nor a press, and when the press was refused: then
    /// there is nothing to ask a model. A sentence with nothing in it is left out, whoever said it, because a provider
    /// refuses such a text, and with it every later request of the thread.
    #[must_use]
    pub fn asked(&self) -> Vec<Message> {
        if self.said().is_none() && self.press.is_none() {
            return Vec::new();
        }
        let mut asked = Vec::new();
        for entry in self.input.history() {
            let said = match &entry.message {
                Said::User(user) => match &user.content {
                    UserMessageContent::String(words) => Message::User(words.clone()),
                    UserMessageContent::Array(parts) => Message::User(words_of(parts)),
                },
                Said::Assistant(assistant) => {
                    Message::Assistant(assistant.content.clone().unwrap_or_default())
                }
                _ => continue,
            };
            let (Message::User(words) | Message::Assistant(words)) = &said else {
                continue;
            };
            if !words.trim().is_empty() {
                asked.push(said);
            }
        }
        // What was said now is the last of the history already. A press is not in it.
        asked.extend(self.press.clone().map(Message::User));
        asked
    }

    /// Has a model draw the surface that `drawing` names, and sends each part of the screen while the answer still
    /// arrives: what [`ModelKit::stream`], [`write`](Self::write) and [`written`](Self::written) do together.
    ///
    /// The application's own screen goes out first, if this turn has not shown it. Then the model writes, and at the
    /// end the surface is whole and can be used, or is what it was before a model that failed. Each request to the
    /// model is told to [`Conversation::attempted`], also when the person leaves in the middle.
    ///
    /// ```no_run
    /// use forma_a2ui::agent::{Drawing, ModelKit, StreamingProvider};
    /// use forma_a2ui::conversation::{Conversation, Failed, Turn};
    ///
    /// async fn reply<C: Conversation, P: StreamingProvider>(turn: &mut Turn<'_, C>, kit: &ModelKit, model: &P) -> Result<(), Failed>
    /// where
    ///     P::Error: std::fmt::Display,
    /// {
    ///     let asked = turn.asked();
    ///     if asked.is_empty() {
    ///         return Ok(()); // nothing was said or pressed
    ///     }
    ///     match turn.draw(kit, model, &Drawing::new("answer", asked)).await {
    ///         // The model or its provider failed: the log has why, and the agent goes on by its rules.
    ///         Err(Failed::Model(_)) => turn.say("I cannot draw that now.").await,
    ///         ended => ended,
    ///     }
    /// }
    /// ```
    ///
    /// # Errors
    ///
    /// - [`Failed::Model`]: the provider failed, or no answer was valid, repairs included. The page shows what it
    ///   showed before the drawing. The words are for your log: those of your provider's error, and never a word for the
    ///   page.
    /// - [`Failed::Surface`]: what you placed for the drawing cannot be drawn. No model was asked.
    /// - Any other: the screen could not be shown, or the run cannot be written, as for [`show`](Self::show) and
    ///   [`write`](Self::write).
    pub async fn draw<P>(
        &mut self,
        kit: &ModelKit,
        model: &P,
        drawing: &Drawing,
    ) -> Result<(), Failed>
    where
        P: StreamingProvider,
        P::Error: fmt::Display,
    {
        if !self.has_shown {
            self.show().await?;
        }
        let surface_id = drawing.surface_id();
        let mut shown = self.shown();
        let mut attempts = Attempts(self.app, Vec::new());
        let mut parts = kit.stream(model, &mut shown, drawing, &mut attempts.1);
        let drawn = loop {
            match parts.next().await {
                Ok(Some(messages)) => self.write(surface_id, parts.page(), &messages).await?,
                Ok(None) => break Ok(()),
                Err(error) => break Err(error),
            }
        };
        drop(parts);
        // Whole, or back to what was there before: either way the surface can be used again.
        self.written(surface_id, &shown).await?;
        drawn.map_err(|error| match error {
            DrawError::Application(problems) => Failed::Surface(problems),
            DrawError::Provider(why) => Failed::Model(format!("the model did not answer: {why}")),
            error => Failed::Model(error.to_string()),
        })
    }
}

/// The words among the parts of a message, each on a line of its own.
fn words_of(parts: &[ContentPart]) -> String {
    let words = parts.iter().filter_map(|part| match part {
        ContentPart::Text(words) => Some(words.text.as_str()),
        _ => None,
    });
    words.collect::<Vec<_>>().join("\n")
}
