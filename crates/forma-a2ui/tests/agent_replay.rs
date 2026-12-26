//! Real answers of models, recorded once, go through the loop: `spec/agent-ui/corpus/model/`.
#![allow(clippy::print_stdout)] // the counts are part of the report

use std::fs;
use std::future::Future;
use std::path::Path;
use std::pin::pin;
use std::task::{Context, Poll, Waker};

use forma_a2ui::agent::{
    Attempt, Drawing, Message, ModelKit, Outcome, Part, Recorded, Reply, ToolCall, Usage,
};
use forma_a2ui::{ValidationConfig, Validator};
use serde_json::{json, Value};

#[path = "support/flat.rs"]
mod support;
use support::flat;

const BASIC: &str = include_str!("../../../packages/a2ui/src/generated/basic-instructions.md");

fn read(path: &str) -> String {
    let path = Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("../..")
        .join(path);
    fs::read_to_string(&path).unwrap_or_else(|error| panic!("{}: {error}", path.display()))
}

fn json_of(path: &str) -> Value {
    serde_json::from_str(&read(path)).unwrap_or_else(|error| panic!("{path}: {error}"))
}

fn kit() -> ModelKit {
    let document = json_of("spec/vendor/a2ui/upstream/catalogs/basic/v1/catalog.json");
    ModelKit::new(&document, BASIC).expect("the catalog and its instructions")
}

/// The recorded model answers at once, so a future is ready when it is first asked.
fn now<F: Future>(future: F) -> F::Output {
    match pin!(future).poll(&mut Context::from_waker(Waker::noop())) {
        Poll::Ready(output) => output,
        Poll::Pending => panic!("nothing here waits"),
    }
}

struct Run {
    name: String,
    /// What the validator of the study said of each reply.
    study: Vec<bool>,
    attempts: Vec<Attempt>,
    sent: Vec<Value>,
}

fn replay() -> Vec<Run> {
    let kit = kit();
    let requests = json_of("spec/agent-ui/corpus/model/requests.json");
    let requests = requests.as_array().expect("a list");
    let recorded = read("spec/agent-ui/corpus/model/replies.jsonl");
    let runs = recorded.lines().map(|line| {
        let run: Value = serde_json::from_str(line).expect("a line of JSON");
        let name = run["run"].as_str().expect("a name").to_owned();
        let request = name.split('.').next().unwrap_or_default();
        let request = requests
            .iter()
            .find(|known| known["id"] == request)
            .expect("its request");
        let mut page = Validator::new(vec![kit.catalog().clone()], ValidationConfig::outgoing());
        for message in request["shown"].as_array().into_iter().flatten() {
            assert_eq!(page.check(message), Ok(()), "{name}: the screen before it");
        }
        let replies = run["replies"].as_array().expect("replies");
        // In the study the model chose the name of a new surface.
        let first = replies[0]["messages"].as_str().expect("text");
        let after = first.split("\"surfaceId\"").nth(1).expect("a surface");
        let surface = after.split('"').nth(1).expect("its id");
        let model = Recorded::new(replies.iter().map(|reply| {
            let count = |key: &str| reply[key].as_u64().expect("a count");
            // The study asked for the messages of the standard. The kit writes those itself now, so each
            // answer goes in without them: its components and its data, and what else the model put beside.
            let messages = reply["messages"].as_str().expect("text");
            let messages = serde_json::from_str(messages).expect("every answer here is JSON");
            Reply {
                calls: vec![ToolCall {
                    name: "draw_surface".to_owned(),
                    arguments: flat(&messages).to_string(),
                }],
                cut_off: false,
                usage: Usage::new(Some(count("tokensIn")), Some(count("tokensOut")))
                    .reasoning(Part::Included(count("reasoning"))),
            }
        }));
        let asked = Message::User(request["ask"].as_str().expect("text").to_owned());
        let mut attempts = Vec::new();
        let drawing = Drawing::new(surface, vec![asked]);
        let sent = now(kit.draw(&model, &mut page, &drawing, &mut attempts));
        Run {
            study: replies
                .iter()
                .map(|reply| reply["valid"] == json!(true))
                .collect(),
            sent: sent.unwrap_or_default(),
            attempts,
            name,
        }
    });
    runs.collect()
}

/// The first letter and number of a run's name is its request.
fn request_of(run: &Run) -> &str {
    run.name.split('.').next().unwrap_or_default()
}

#[test]
fn the_recorded_answers_pass_as_often_as_the_study_counted_but_for_two_known_reasons() {
    let runs = replay();
    let within = |valid: &[bool], calls: usize| valid.iter().take(calls).any(|valid| *valid);
    let ours = |run: &Run| -> Vec<bool> {
        let outcomes = run.attempts.iter().map(|attempt| &attempt.outcome);
        outcomes.map(|outcome| *outcome == Outcome::Valid).collect()
    };
    let count = |calls: usize| {
        let study = runs.iter().filter(|run| within(&run.study, calls)).count();
        (
            study,
            runs.iter().filter(|run| within(&ours(run), calls)).count(),
        )
    };
    println!(
        "of {} runs, valid in the study and here: {:?} at once, {:?} after one repair",
        runs.len(),
        count(1),
        count(2)
    );
    assert_eq!(runs.len(), 144);
    assert_eq!(count(1), (135, 140));
    assert_eq!(count(2), (144, 140));

    // The model set `sendDataModel`, which the study's instructions offered and only the application may.
    // The study took these answers, so it recorded no repair of them.
    let flagged = [
        "b07.signatures.sonnet-5-6.1",
        "b08.schema.sonnet-5-6.2",
        "b08.signatures.sonnet-5-6.1",
        "b08.signatures.sonnet-5-6.2",
    ];
    for run in &runs {
        let refused = matches!(run.attempts[0].outcome, Outcome::Refused(_));
        match (run.study[0], ours(run)[0]) {
            (true, true) => assert!(!run.sent.is_empty(), "{}", run.name),
            (true, false) => assert!(
                refused && flagged.contains(&run.name.as_str()),
                "{}",
                run.name
            ),
            // A date and time without a zone, `2026-04-01T00:00`: ISO 8601 allows it and so does the crate.
            (false, true) => assert_eq!(request_of(run), "b09", "{}", run.name),
            (false, false) => panic!("{}: refused by both", run.name),
        }
    }
    let taken_here = runs
        .iter()
        .filter(|run| !run.study[0] && ours(run)[0])
        .count();
    assert_eq!(taken_here, 9);
}

#[test]
fn an_answer_that_is_refused_never_leaves_the_loop() {
    let runs = replay();
    let gave_up = runs.iter().filter(|run| {
        run.attempts
            .last()
            .is_some_and(|last| last.outcome != Outcome::Valid)
    });
    let gave_up: Vec<&Run> = gave_up.collect();
    assert_eq!(gave_up.len(), 144 - 140);
    assert!(gave_up.iter().all(|run| run.sent.is_empty()));
    let sent = runs.iter().flat_map(|run| &run.sent);
    let sent: Vec<String> = sent.map(Value::to_string).collect();
    assert!(sent.len() >= 140);
    assert!(sent
        .iter()
        .all(|message| !message.contains("\"sendDataModel\"")));
}

/// A schema that refuses what the catalog takes would steer a model away from valid screens.
#[test]
fn the_tools_schema_takes_every_answer_that_was_drawn() {
    let whole = kit().whole_schema();
    let short = kit();
    // The form for a new surface, or the one for a surface that is up.
    let refused = |kit: &ModelKit, answer: &Value| {
        let up = answer.get("updateDataModel").is_some();
        let schema = &kit.tools()[usize::from(up)].parameters;
        !fits(schema, answer, &schema["$defs"])
    };
    let runs = replay();
    let drawn: Vec<&Run> = runs.iter().filter(|run| !run.sent.is_empty()).collect();
    assert_eq!(drawn.len(), 140);
    let mut changes = 0;
    for run in drawn {
        let answer = flat(&json!(run.sent));
        changes += usize::from(answer.get("updateDataModel").is_some());
        for kit in [&whole, &short] {
            assert!(!refused(kit, &answer), "{}", run.name);
        }
    }
    assert!(changes > 10, "{changes} answers change a screen that is up");

    let screen = |component: Value| json!({ "components": [component] });
    let right = screen(json!({ "id": "root", "component": "Text", "text": "a" }));
    for kit in [&whole, &short] {
        assert!(!refused(kit, &right));
        assert!(refused(kit, &json!({ "components": [] })));
        assert!(refused(kit, &json!({ "dataModel": {} })));
        assert!(refused(
            kit,
            &screen(json!({ "id": "root", "component": "Script" }))
        ));
        assert!(refused(
            kit,
            &screen(json!({ "component": "Text", "text": "a" }))
        ));
        // Neither form has a place for what the application writes.
        for name in [
            "sendDataModel",
            "surfaceId",
            "catalogId",
            "messages",
            "version",
        ] {
            let mut named = right.clone();
            named[name] = json!("main");
            assert!(refused(kit, &named), "{name}");
            named["updateDataModel"] = json!([{ "path": "/a", "value": 1 }]);
            assert!(refused(kit, &named), "{name} in a change");
        }
        let change = |update: Value| json!({ "updateDataModel": [update] });
        assert!(!refused(
            kit,
            &change(json!({ "path": "/a", "value": null }))
        ));
        assert!(refused(
            kit,
            &change(json!({ "path": "/a", "value": 1, "surfaceId": "other" }))
        ));
        assert!(refused(kit, &json!({ "updateDataModel": [] })));
    }
    // Only the whole schema knows the settings of a component.
    for wrong in [
        json!({ "id": "root", "component": "Text" }),
        json!({ "id": "root", "component": "Text", "text": "a", "size": 4 }),
    ] {
        assert!(refused(&whole, &screen(wrong.clone())));
        assert!(!refused(&short, &screen(wrong)));
    }
}

/// Whether a value fits a schema. It knows the keywords the tool's schema uses and stops at any other.
fn fits(schema: &Value, value: &Value, definitions: &Value) -> bool {
    let fits = |schema: &Value, value: &Value| fits(schema, value, definitions);
    let number = |limit: &Value| value.as_f64().zip(limit.as_f64());
    let Some(keywords) = schema.as_object() else {
        return *schema == json!(true);
    };
    keywords
        .iter()
        .all(|(keyword, says)| match keyword.as_str() {
            "$defs" => true,
            "$ref" => {
                let name = says.as_str().and_then(|to| to.strip_prefix("#/$defs/"));
                fits(&definitions[name.expect("a definition of its own")], value)
            }
            "anyOf" => list(says).iter().any(|member| fits(member, value)),
            "const" => says == value,
            "enum" => list(says).contains(value),
            "type" => match says.as_str().expect("one type") {
                "string" => value.is_string(),
                "boolean" => value.is_boolean(),
                "array" => value.is_array(),
                "object" => value.is_object(),
                "number" => value.is_number(),
                "integer" => value.as_f64().is_some_and(|number| number.fract() == 0.0),
                other => panic!("the type {other}"),
            },
            "minimum" => number(says).is_none_or(|(number, least)| number >= least),
            "minItems" => value
                .as_array()
                .is_none_or(|items| json!(items.len()).as_u64() >= says.as_u64()),
            "items" => {
                let mut items = value.as_array().into_iter().flatten();
                items.all(|item| fits(says, item))
            }
            "required" => value.as_object().is_none_or(|object| {
                let mut names = list(says).iter().filter_map(Value::as_str);
                names.all(|name| object.contains_key(name))
            }),
            "properties" => value.as_object().is_none_or(|object| {
                let described = says.as_object().expect("schemas").iter();
                let mut held =
                    described.filter_map(|(name, inner)| Some((inner, object.get(name)?)));
                held.all(|(inner, value)| fits(inner, value))
            }),
            "additionalProperties" => value.as_object().is_none_or(|object| {
                let described = |name: &String| schema["properties"].get(name).is_some();
                let mut others = object.iter().filter(|(name, _)| !described(name));
                others.all(|(_, inner)| fits(says, inner))
            }),
            other => panic!("the keyword {other}"),
        })
}

fn list(value: &Value) -> &[Value] {
    value.as_array().expect("a list")
}
