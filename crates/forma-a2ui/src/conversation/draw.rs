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
    /// | A surface that [`write`](Self::write) wrote, as [`draw`](Self::draw) does | It is written out. Or it is bound to data that the model wrote or that a person typed into a field of the Basic Catalog, and the page has the thread's last run. An entry that reads `/app` in any way is named: by a path, from a row of a list that is there, in the arguments of a call, in a text with `${…}`, or as a whole object above it. So is a `formatString` whose text is only known in the page, because it may hold such a path, and a call of a function that is not of the Basic Catalog. So is an entry that reads a member of the data which a component of your own catalog is bound to, and every binding on a surface where an action calls a function of your own catalog: see below |
    /// | A surface of your own screen | It is a text, and bound, and nothing else, to a member of the data that the screen wrote as `""`, and where it never wrote anything but that or what the page returned from there: then what comes back was typed into a field. What you wrote out, or bound to a member that you ever placed something in or did not write, is named. So is a choice, a number and a yes or no: what a person picks are your words. So is what a component or a function of your own catalog may have written, as above. And so is everything on a surface that [`write`](Self::write) wrote on too, and on one that the thread showed before it kept a record of what was placed: a thread of a release before this one |
    ///
    /// What cannot be told apart is not told. What an entry reads is decided when the action is offered, and the
    /// thread keeps one letter of it for each entry. The rest is decided when the request is taken, from what the
    /// thread kept, so it holds after a restart too. A value that is told is bounded as the shape of your data is
    /// (16,384 bytes together), and nothing of the sentence ends its line.
    ///
    /// **What a component of your own catalog writes is yours, and not the person's.** A view writes with `set` into
    /// the path that the model bound a setting to: the key of the row that was pressed, or what a person typed into a
    /// field of your own. Nothing in a catalog says yet which of the two a setting is, so an entry that reads the
    /// member of the data where such a setting is bound is named, and a model is not told what a person typed into a
    /// component of your own. The member is the first name of the path: a model that binds `selected` of your table
    /// to `/ui/selected` has everything under `/ui` named. The Basic Catalog and Forma Data are known: their fields
    /// hold what a person typed, and a `Table` writes the key of the column that a person sorted by, which is a name
    /// that you gave the column and no value of a row. A function of your own catalog may write anywhere while an
    /// action runs, so a surface on which an action calls one has every binding named. **Both hold until the surface is
    /// removed**, also when the model takes the component away or binds it to another path: what it wrote stays in the
    /// page's data.
    ///
    /// **What a press does say of a record is one yes or no.** A model may give a button a rule in `@checks` that reads
    /// `/app`, and a person can press it only while the rule holds. And an entry that is named stood for something:
    /// the page leaves out one that did not. Where a model may not know even that, answer such a press by your rules.
    ///
    /// On a page that does not have the thread's last run a binding is named in other words, because the page may
    /// show an older surface, with the same button bound to a record:
    ///
    /// ```text
    /// The person pressed "send" with {"lit":"yes"}. It also brought "name" from a page that may show an older screen, so you are not told it. Ask the person to send it again.
    /// ```
    ///
    /// The press brought the page the last run, so the same press is told when it is sent again.
    ///
    /// **A surface that you write yourself with [`write`](Self::write) is taken for a model's**: place your records
    /// under `/app` there, as [`Drawing::with_data`] does, or a press tells them.
    ///
    /// **Where your screen gives a button another binding under the same name of an entry, build the surface with
    /// `send_data_model()`**, or give the entry another name. A page that is still open may have the button as it was. The
    /// value that it brings is then held against the data that it returns. Without that data a record that the older
    /// button was bound to is taken for what was typed. The same holds for a surface that your screen took away and
    /// makes again after the thread has had 64 others: its record of what was placed is gone by then.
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
    /// **Draw on a surface id of its own, and not on one of your screen.** A model changes the surface that is there, so
    /// of one that your screen makes it is told the components and all of the data outside `/app`, your records too.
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
