//! A thread as snapshots: how a page gets back what it does not have.
//!
//! The standard has no other form for it. A message that is streamed again would be
//! added to the one the page holds (`events/lifecycle.mdx`, "Several runs on one stream").

use std::collections::BTreeSet;

use serde_json::{json, Map, Value};

use crate::sse::write_json;
use crate::store::{id_of, Count, Entry, Thread};
use crate::trust::plain_words;
use crate::types::{
    ActivityMessage, ActivitySnapshotEvent, Event, Message, MessagesSnapshotEvent, RunAgentInput,
    StateSnapshotEvent,
};

/// The bytes of JSON one event may have. A page reads 1 MiB, and what stands around
/// the value has room beside it.
pub(crate) const ROOM: usize = 1_048_576 - 1_024;

/// The member of `forwardedProps` with Forma's additions, and two of them.
const FORMA: &str = "forma";
const REPLAY: &str = "replay";
const CONSENT: &str = "consent";
const FOLLOWS: &str = "follows";
const VERSION: u64 = 1;

/// Whether the request asks for the thread as it is, and for no run of the agent:
/// `forwardedProps.forma.replay` with the version 1. Takes the member out, because
/// it is for this crate and not for the application.
pub(crate) fn is_asked(input: &mut RunAgentInput) -> bool {
    take_addition(input, REPLAY).is_some()
}

/// The run that the page says it has all of the thread up to: `forwardedProps.forma.follows`
/// with the version 1. Taken out, because it is for this crate. It is the page's word, and
/// it decides only whether that page is sent changes or everything.
pub(crate) fn follows(input: &mut RunAgentInput) -> Option<String> {
    let said = take_addition(input, FOLLOWS)?;
    said["runId"].as_str().map(str::to_owned)
}

/// What the page says of the consent to its tools, by the id of the call:
/// `forwardedProps.forma.consent`. It is for the audit log alone. Taken out also
/// without one, or each result would be followed by a word on what was dropped.
pub(crate) fn consents(input: &mut RunAgentInput) -> Map<String, Value> {
    match take_addition(input, CONSENT)
        .as_mut()
        .map(|it| it["calls"].take())
    {
        Some(Value::Object(calls)) => calls,
        _ => Map::new(),
    }
}

/// Takes one of Forma's additions out of a request, and gives it if it has the version
/// that this crate reads.
fn take_addition(input: &mut RunAgentInput, name: &str) -> Option<Value> {
    let props = input.forwarded_props.as_mut()?.as_object_mut()?;
    let forma = props.get_mut(FORMA)?.as_object_mut()?;
    let taken = forma.remove(name)?;
    if forma.is_empty() {
        props.remove(FORMA);
    }
    let is_ours = taken.is_object() && taken["version"] == json!(VERSION);
    is_ours.then_some(taken)
}

/// What the page wrote and the thread does not hold: words it will send again, and
/// answers to calls that wait. A snapshot without them would take them off the page.
pub(crate) fn only_on_the_page(sent: &[Message], thread: &Thread) -> Vec<Message> {
    let is_new = |message: &&Message| id_of(message).is_some_and(|id| thread.message(id).is_none());
    let new = sent.iter().filter(is_new);
    new.filter_map(|message| match message {
        Message::User(_) => Some(plain_words(message.clone())),
        Message::Tool(result) => {
            let waits = thread.waiting_tool(&result.tool_call_id).is_some();
            waits.then(|| plain_words(message.clone()))
        }
        _ => None,
    })
    .collect()
}

/// The thread as snapshots: the state, its messages with the activities at their
/// places, and each activity that does not fit in with the messages.
///
/// The state comes first. The messages of a page say whether it is behind, so one
/// that lost the rest of the response must not have them without the state. Where it
/// `is_servers`, no page gets it.
///
/// The messages go in one event, because each such event is the whole conversation.
/// When there is no room for all, the oldest stay out, and `metadata.forma.leftOut`
/// says how many are missing. `own` are messages that only the page has.
///
/// The ones in `brought` came with this request. If there is no room for them, no
/// messages are sent: the page would lose what it has just shown.
///
/// The request `named` what the page holds. A snapshot moves nothing there and puts
/// what is new at the end. So if the page has something that stands behind a message
/// it missed, a snapshot of what comes before that is sent first.
pub(crate) fn snapshots(
    thread: &Thread,
    own: Vec<Message>,
    brought: &[String],
    named: &BTreeSet<String>,
    is_servers: bool,
) -> Vec<Event> {
    let mut events: Vec<Event> = thread
        .state()
        .filter(|_| !is_servers)
        .cloned()
        .map(state_event)
        .into_iter()
        .collect();
    let mut apart: Vec<&ActivityMessage> = Vec::new();
    let entries = thread.entries();

    let own_size: Option<usize> = own.iter().map(size_in_list).sum();
    let mut left = own_size.and_then(|size| ROOM.checked_sub(size));
    let tail = thread.tail(left.unwrap_or_default(), false, true);
    let is_kept = |at: usize| at >= tail.first || tail.question == Some(at);
    let has_brought = |id: &String| {
        let is_it = |entry: &Entry| id_of(&entry.message) == Some(id);
        entries.iter().position(is_it).is_some_and(is_kept)
    };
    if !brought.iter().all(has_brought) {
        left = None;
    }

    if let Some(mut left) = left {
        let kept: Vec<&Message> = (0..entries.len())
            .filter(|at| is_kept(*at))
            .map(|at| &entries[at].message)
            .collect();
        let used: Option<usize> = kept.iter().map(|message| size_in_list(message)).sum();
        left = left.saturating_sub(used.unwrap_or(ROOM));
        let mut messages = Vec::with_capacity(kept.len() + own.len());
        let mut fits = |activity: &ActivityMessage| {
            let size = size_in_list(&Message::Activity(activity.clone()));
            let rest = size.and_then(|size| left.checked_sub(size));
            left = rest.unwrap_or(left);
            rest.is_some()
        };
        let mut place = |messages: &mut Vec<Message>, after: Option<&str>| {
            for (behind, activity) in thread.shown() {
                let is_there = |id: &str| kept.iter().any(|message| id_of(message) == Some(id));
                if behind.filter(|id| is_there(id)) != after {
                    continue;
                }
                if fits(activity) {
                    messages.push(Message::Activity(activity.clone()));
                } else {
                    apart.push(activity);
                }
            }
        };
        place(&mut messages, None);
        for message in &kept {
            messages.push((*message).clone());
            place(&mut messages, id_of(message));
        }
        let left_out = thread.left_out() + entries.len() - kept.len();
        let metadata = (left_out > 0).then(|| {
            let note = json!({"version": VERSION, "leftOut": left_out});
            [(FORMA.to_owned(), note)].into()
        });
        let mut send = |messages| {
            events.push(Event::MessagesSnapshot(MessagesSnapshotEvent {
                messages,
                metadata: metadata.clone(),
                ..Default::default()
            }));
        };
        // Behind all the rest, or the page would send them as something said long ago.
        messages.extend(own);
        if let Some(at) = out_of_place(&messages, named) {
            let (before, behind) = messages.split_at(at);
            // An activity that went off the page would lose what was typed into it. A page
            // that names none may have them all the same.
            let is_activity = |message: &&Message| matches!(message, Message::Activity(_));
            let mut activities = messages.iter().filter(is_activity);
            let names_any = activities.any(|it| is_in(named, it));
            let stays = behind.iter().filter(is_activity);
            let stays = stays.filter(|message| !names_any || is_in(named, message));
            send(before.iter().chain(stays).cloned().collect());
        }
        send(messages);
    } else {
        apart.extend(thread.activities());
    }
    events.extend(apart.into_iter().map(activity_event));
    events
}

/// The ids of the messages that the page has once it has read the `head` of the response: those it `named`, and those
/// it is sent there.
pub(crate) fn on_page(mut named: BTreeSet<String>, head: &[Event]) -> BTreeSet<String> {
    for event in head {
        if let Event::MessagesSnapshot(event) = event {
            named.extend(event.messages.iter().filter_map(id_of).map(str::to_owned));
        }
    }
    named
}

fn is_in(named: &BTreeSet<String>, message: &Message) -> bool {
    id_of(message).is_some_and(|id| named.contains(id))
}

/// The first message that the page has and that stands behind one it does not have.
fn out_of_place(messages: &[Message], named: &BTreeSet<String>) -> Option<usize> {
    let mut is_missing = false;
    messages.iter().position(|message| {
        let is_said = !matches!(message, Message::Activity(_));
        is_missing |= is_said && !is_in(named, message);
        is_missing && is_said && is_in(named, message)
    })
}

pub(crate) fn state_event(snapshot: Value) -> Event {
    Event::StateSnapshot(StateSnapshotEvent {
        snapshot,
        ..Default::default()
    })
}

pub(crate) fn activity_event(activity: &ActivityMessage) -> Event {
    Event::ActivitySnapshot(ActivitySnapshotEvent {
        message_id: activity.id.clone(),
        activity_type: activity.activity_type.clone(),
        content: activity.content.clone(),
        replace: Some(true),
        subagent_run_id: activity.subagent_run_id.clone(),
        ..Default::default()
    })
}

/// How long an event is as JSON. `None` if a page does not read it: it is too long, or nested too deep.
pub(crate) fn size_of(event: &Event) -> Option<usize> {
    let mut count = Count(0);
    write_json(event, &mut count).ok()?;
    Some(count.0).filter(|size| *size <= ROOM)
}

/// What a message takes of a list of messages in an event, with its comma.
fn size_in_list(message: &Message) -> Option<usize> {
    let mut count = Count(1);
    // Three levels: the event, the list, and what a list of one adds.
    write_json(&json_list(message), &mut count).ok()?;
    Some(count.0)
}

/// As deep as the message stands in the event.
fn json_list(message: &Message) -> [[&Message; 1]; 1] {
    [[message]]
}
