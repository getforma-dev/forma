//! A run that the inspector of `@getforma/a2ui` recorded in a page, sent to a handler again.

use std::collections::BTreeMap;

use serde::Deserialize;

use super::{before, Held, Refused, TestPage};
use crate::store::{calls_of, id_of};
use crate::types::{Event, Message, RunAgentInput, RunFinishedOutcome};

/// What of the file is needed here. The format is in `packages/a2ui/src/inspector/recording.ts`.
#[derive(Deserialize)]
struct Recording {
    format: String,
    version: u32,
    runs: Vec<RecordedRun>,
}

#[derive(Deserialize)]
struct RecordedRun {
    status: String,
    failure: Option<Failure>,
    /// Absent when the page refused the request itself.
    request: Option<RunAgentInput>,
    events: Vec<RecordedEvent>,
    missing: usize,
}

#[derive(Deserialize)]
struct Failure {
    kind: Option<String>,
}

#[derive(Deserialize)]
struct RecordedEvent {
    event: Event,
}

/// How a run ended, as far as it is the same for another model and in a file with stand-ins.
#[derive(Debug, Clone, Copy, PartialEq)]
enum End {
    Finished,
    WaitsForCalls(usize),
    Asked(usize),
    Cancelled,
    Failed,
    Refused,
}

impl TestPage {
    /// Sends the requests of a recording, one after the other, and gives the events of those that the endpoint took.
    /// `file` is what the inspector of `@getforma/a2ui` exported.
    ///
    /// The person says and presses the same, and the tools of the page return the same. The ids that the server gave
    /// out are those of this conversation, and so is the state, unless the page had changed it. Each run has to end as
    /// the recorded one did. What was said on the way is for your test to judge.
    ///
    /// # Panics
    ///
    /// When a run ends in another way, or breaks a rule as for [`run`](Self::run), and when the file is no recording or
    /// has not kept all of its events.
    pub async fn replay(&mut self, file: &str) -> Vec<Vec<Event>> {
        let recording: Recording = serde_json::from_str(file)
            .unwrap_or_else(|error| panic!("this is no recording that can be read: {error}"));
        assert!(
            recording.format == "forma-a2ui-recording" && recording.version == 1,
            "this is no recording that can be read: it is {} {}",
            recording.format,
            recording.version
        );
        let mut theirs = Held::default();
        let mut answers = Vec::new();
        for (index, run) in recording.runs.into_iter().enumerate() {
            assert!(
                run.missing == 0,
                "this recording is not whole: {} events of run {index} were not kept",
                run.missing
            );
            let Some(request) = run.request else {
                continue;
            };
            let events: Vec<Event> = run.events.into_iter().map(|it| it.event).collect();
            let expected = match (run.status.as_str(), run.failure.and_then(|it| it.kind)) {
                ("finished" | "failed", _) => Some(end_of(&events)),
                (_, Some(kind)) if kind == "http" => Some(End::Refused),
                // The page heard only a part of it.
                _ => None,
            };
            let input = self.again(&theirs, &request);
            let answer = self.run(input).await;
            let now = match &answer {
                Ok(events) => end_of(events),
                Err(_) => End::Refused,
            };
            if let Some(expected) = expected {
                assert!(
                    now == expected,
                    "run {index} of the recording ended as {expected:?}, and now as {now:?}{}",
                    why(&answer)
                );
            }
            // A page that was refused did not take over what it sent.
            if expected != Some(End::Refused) {
                theirs.take(request, &events);
            }
            answers.extend(answer);
        }
        answers
    }

    /// The recorded request, as the page of this conversation sends it.
    fn again(&mut self, theirs: &Held, request: &RunAgentInput) -> RunAgentInput {
        let ids = same(theirs, &self.held);
        let ours = |id: &mut String| {
            if let Some(ours) = ids.get(id.as_str()) {
                id.clone_from(ours);
            }
        };
        self.tools = request.tools.clone().unwrap_or_default();
        self.says_state = request.state.is_some();
        let mut input = self.request();
        if request.state.as_ref() != theirs.thread.state() {
            input.state.clone_from(&request.state);
        }
        input.context.clone_from(&request.context);
        input.forwarded_props.clone_from(&request.forwarded_props);
        let is_new = |message: &&Message| {
            id_of(message).is_some_and(|id| theirs.thread.message(id).is_none())
        };
        for message in request.messages.iter().filter(is_new) {
            let mut message = message.clone();
            if let Message::Tool(result) = &mut message {
                ours(&mut result.tool_call_id);
            }
            input.messages.push(message);
        }
        input.resume.clone_from(&request.resume);
        for entry in input.resume.iter_mut().flatten() {
            ours(&mut entry.interrupt_id);
        }
        input
    }
}

/// The ids that the server gave out in the recording, with those that stand at the same place of this conversation.
fn same(theirs: &Held, ours: &Held) -> BTreeMap<String, String> {
    let calls = |held: &Held| -> Vec<String> {
        let entries = held.thread.entries().iter();
        let calls = entries.flat_map(|entry| calls_of(&entry.message));
        calls.map(|call| call.id.clone()).collect()
    };
    let questions = |held: &Held| -> Vec<String> {
        let interrupts = held.interrupts.iter();
        interrupts.map(|interrupt| interrupt.id.clone()).collect()
    };
    let calls = calls(theirs).into_iter().zip(calls(ours));
    let questions = questions(theirs).into_iter().zip(questions(ours));
    calls.chain(questions).collect()
}

fn end_of(events: &[Event]) -> End {
    let Some(Event::RunFinished(end)) = events.last() else {
        return End::Failed;
    };
    match &end.outcome {
        Some(RunFinishedOutcome::Interrupt(outcome)) => End::Asked(outcome.interrupts.len()),
        Some(RunFinishedOutcome::Cancelled(_)) => End::Cancelled,
        Some(RunFinishedOutcome::Success(outcome)) => match &outcome.pending_tool_call_ids {
            Some(calls) if !calls.is_empty() => End::WaitsForCalls(calls.len()),
            _ => End::Finished,
        },
        _ => End::Finished,
    }
}

fn why(answer: &Result<Vec<Event>, Refused>) -> String {
    match answer {
        Ok(events) => before(events),
        Err(refused) => format!("\n{refused:?}"),
    }
}
