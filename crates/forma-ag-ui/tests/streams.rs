//! Upstream's 1.0 stream corpus, read as what a producer sends.
//!
//! A stream a reader has to reject is one the sequencer has to refuse. A stream
//! a reader accepts passes, unless the reader only tolerates it.

use std::collections::BTreeMap;
use std::fs;
use std::path::Path;

use forma_ag_ui::types::Event;
use forma_ag_ui::{SequenceError, Sequencer};
use serde_json::{json, Value};

/// Streams a reader survives and a producer must still not send, with the rule.
fn tolerated() -> BTreeMap<&'static str, fn(&SequenceError) -> bool> {
    use SequenceError as E;
    let undescribed: fn(&E) -> bool = |error| matches!(error, E::NotDescribed { .. });
    let version: fn(&E) -> bool = |error| *error == E::Version;
    // FORMA-522 brings the order rules of these two families.
    let later: fn(&E) -> bool = |error| *error == E::Unsupported;
    let mut streams: BTreeMap<&str, fn(&E) -> bool> = BTreeMap::new();
    streams.insert("activity-delta-missing-target-tolerated", |error| {
        matches!(error, E::NoActivity { .. })
    });
    streams.insert("state-delta-unappliable-warns-and-keeps", |error| {
        matches!(error, E::PatchDoesNotApply { .. })
    });
    for name in [
        "era-0-0-45-thinking-translated",
        "state-delta-unknown-op-dropped",
        "unknown-event-dropped",
        "unknown-outcome-stripped",
        "unknown-part-in-message-list",
    ] {
        streams.insert(name, undescribed);
    }
    for name in [
        "producer-declares-newer-version-warns",
        "producer-declares-uninterpretable-version-warns",
    ] {
        streams.insert(name, version);
    }
    for name in [
        "encrypted-value-unknown-entity-tolerated",
        "era-0-0-57-subagent-dropped-with-warning",
        "era-current-peer-keeps-modern-content",
        "reasoning-span-and-message",
        "subagent-terminal-closes-open-chunk-stream",
    ] {
        streams.insert(name, later);
    }
    streams
}

/// The stream's first refusal. A document the types cannot hold is one too: no
/// caller can build it.
fn first_refusal(stream: &[Value]) -> Option<Result<SequenceError, serde_json::Error>> {
    let mut sequencer = Sequencer::new(&[], Some(json!({}))).expect("a sequencer");
    for value in stream {
        let mut value = value.clone();
        // Many streams leave the version out, which is not what they are about.
        if value["type"] == "RUN_STARTED" && value["protocolVersion"].is_null() {
            value["protocolVersion"] = json!("1.0");
        }
        match serde_json::from_value::<Event>(value) {
            Ok(event) => match sequencer.check(&event) {
                Ok(()) => {}
                Err(error) => return Some(Ok(error)),
            },
            Err(error) => return Some(Err(error)),
        }
    }
    None
}

#[test]
fn the_sequencer_agrees_with_every_stream_of_the_corpus() {
    let folder = Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("../../spec/vendor/ag-ui/upstream/spec/1.0/conformance/streams");
    let mut tolerated = tolerated();
    let (mut passed, mut refused) = (0, 0);
    let mut wrong = Vec::new();
    for entry in fs::read_dir(folder).expect("the vendored corpus") {
        let path = entry.expect("an entry").path();
        if path.extension().is_none_or(|extension| extension != "json") {
            continue;
        }
        let text = fs::read_to_string(&path).expect("a file");
        let document: Value = serde_json::from_str(&text).expect("JSON");
        let name = document["name"].as_str().expect("a name").to_owned();
        let stream = document["stream"].as_array().expect("a stream");
        let refusal = first_refusal(stream);
        let right = match (document["expect"]["outcome"].as_str(), &refusal) {
            (Some("failed"), Some(Ok(error))) => *error != SequenceError::Version,
            (Some("failed"), refusal) => refusal.is_some(),
            (Some("completed"), refusal) => match (tolerated.remove(name.as_str()), refusal) {
                (Some(rule), Some(Ok(error))) => rule(error),
                (None, None) => true,
                _ => false,
            },
            _ => false,
        };
        if !right {
            wrong.push(format!("{name}: {refusal:?}"));
        }
        if refusal.is_some() {
            refused += 1;
        } else {
            passed += 1;
        }
    }
    assert!(wrong.is_empty(), "{wrong:#?}");
    assert!(
        tolerated.is_empty(),
        "not in the corpus: {:?}",
        tolerated.keys()
    );
    // All 68, so that a stream nobody read shows.
    assert_eq!((passed, refused), (34, 34));
}
