//! A kit of several catalogs, and a table and a figure that the application places: what a model is told, what the
//! kit writes for it, and what is refused before a model is asked.

use std::future::Future;
use std::pin::pin;
use std::sync::Arc;
use std::task::{Context, Poll, Waker};

use forma_a2ui::agent::{
    Asked, Attempt, DrawError, Drawing, Message, ModelKit, NothingRecorded, Outcome, Recorded,
    Reply, ToolCall, Usage,
};
use forma_a2ui::dataset::{Column, Dataset, Figure, Good, Order, CATALOG_ID};
use forma_a2ui::types::ErrorCode;
use forma_a2ui::{Catalog, ValidationConfig, Validator};
use serde_json::{json, Value};

const BASIC_TEXT: &str = include_str!("../../../packages/a2ui/src/generated/basic-instructions.md");
const DATA_TEXT: &str = include_str!("../../../packages/a2ui-data/src/generated/instructions.md");
const WORKSHOP_TEXT: &str =
    include_str!("../../../packages/a2ui/tests/fixtures/workshop/generated/instructions.md");
const BASIC: &str = "https://a2ui.org/specification/v1_0/catalogs/basic/catalog.json";
const RULES: &str = include_str!("../src/agent/rules.md");
const SEVERAL: &str = include_str!("../src/agent/rules-catalogs.md");

fn json_of(path: &str) -> Value {
    let path = std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("../..")
        .join(path);
    let text = std::fs::read_to_string(&path).unwrap_or_else(|error| panic!("{path:?}: {error}"));
    serde_json::from_str(&text).unwrap_or_else(|error| panic!("{path:?}: {error}"))
}

fn basic() -> Value {
    json_of("spec/vendor/a2ui/upstream/catalogs/basic/v1/catalog.json")
}

fn data() -> Value {
    json_of("packages/a2ui-data/src/generated/catalog.json")
}

fn workshop() -> Value {
    json_of("packages/a2ui/tests/fixtures/workshop/generated/catalog.json")
}

/// The Basic Catalog for the surface, and Forma Data beside it.
fn kit() -> ModelKit {
    let kit = ModelKit::new(&basic(), BASIC_TEXT).expect("the Basic Catalog");
    kit.with_catalog(&data(), DATA_TEXT).expect("Forma Data")
}

fn page(kit: &ModelKit) -> Validator {
    Validator::new(kit.catalogs().to_vec(), ValidationConfig::outgoing())
}

fn now<F: Future>(future: F) -> F::Output {
    match pin!(future).poll(&mut Context::from_waker(Waker::noop())) {
        Poll::Ready(output) => output,
        Poll::Pending => panic!("nothing here waits"),
    }
}

fn reply(arguments: &Value) -> Reply {
    Reply {
        calls: vec![ToolCall {
            name: "draw_surface".to_owned(),
            arguments: arguments.to_string(),
        }],
        cut_off: false,
        usage: Usage::new(Some(100), Some(10)),
    }
}

struct Drawn {
    result: Result<Vec<Value>, DrawError<NothingRecorded>>,
    attempts: Vec<Attempt>,
    asked: Vec<Asked>,
}

impl Drawn {
    fn outcomes(&self) -> Vec<Outcome> {
        let outcomes = self.attempts.iter().map(|attempt| attempt.outcome.clone());
        outcomes.collect()
    }

    /// All that a model was told in one call: the system text, the tool and every message.
    fn told(&self) -> Vec<String> {
        let told = |asked: &Asked| {
            let mut all = format!("{}\n{}", asked.system, json!(asked.tool));
            for message in &asked.messages {
                match message {
                    Message::User(text) | Message::Assistant(text) => all.push_str(text),
                    other => panic!("no drawing here has {other:?}"),
                }
                all.push('\n');
            }
            all
        };
        self.asked.iter().map(told).collect()
    }

    /// What the kit said about the screen and the data, in the first call.
    fn said(&self) -> &str {
        match self.asked[0].messages.last() {
            Some(Message::User(text)) => text,
            other => panic!("{other:?}"),
        }
    }
}

fn draw_with(
    kit: &ModelKit,
    page: &mut Validator,
    drawing: &Drawing,
    replies: Vec<Reply>,
) -> Drawn {
    let model = Recorded::new(replies);
    let mut attempts = Vec::new();
    let result = now(kit.draw(&model, page, drawing, &mut attempts));
    Drawn {
        result,
        attempts,
        asked: model.asked(),
    }
}

/// The same through `stream`, with the first answer in pieces of seven bytes.
fn stream_with(
    kit: &ModelKit,
    page: &mut Validator,
    drawing: &Drawing,
    replies: Vec<Reply>,
) -> Drawn {
    let model = Recorded::new(replies).in_pieces_of(7);
    let mut attempts = Vec::new();
    let mut sent = Vec::new();
    let result = {
        let mut stream = kit.stream(&model, page, drawing, &mut attempts);
        loop {
            match now(stream.next()) {
                Ok(Some(messages)) => sent.extend(messages),
                Ok(None) => break Ok(sent),
                Err(error) => break Err(error),
            }
        }
    };
    Drawn {
        result,
        attempts,
        asked: model.asked(),
    }
}

fn ask(words: &str) -> Drawing {
    Drawing::new("main", vec![Message::User(words.to_owned())])
}

fn weeks() -> Dataset {
    let records = [
        json!({ "week": "2026-11-30", "parcels": 45310 }),
        json!({ "week": "2026-12-07", "parcels": 48210 }),
    ];
    let columns = [
        Column::date("week", "Week of"),
        Column::number("parcels", "Parcels"),
    ];
    let table = Dataset::from_records(columns, &records).expect("a table");
    table.sorted_by("week", Order::Ascending).expect("in order")
}

fn this_week() -> Figure {
    let figure = Figure::new(48210).and_then(|figure| figure.previous(45310));
    figure.expect("a figure").period("week 49").good(Good::Up)
}

/// A sentence, two figures and a table: what a model writes for it, with no catalog anywhere.
fn week_screen() -> Value {
    json!({ "components": [
        { "id": "root", "component": "Column", "children": ["title", "figures", "table"] },
        { "id": "title", "component": "Text", "text": "## This week" },
        { "id": "figures", "component": "Row", "children": ["parcels", "late"] },
        { "id": "parcels", "component": "Figure", "label": "Parcels delivered", "figure": { "@path": "/app/week" } },
        { "id": "late", "component": "Figure", "label": "Delivered late", "figure": { "@path": "/app/late" } },
        { "id": "table", "component": "Table", "title": "Parcels by week", "data": { "@path": "/app/parcels" } }
    ] })
}

fn week_drawing() -> Drawing {
    let late = Figure::new(2.1).expect("a figure").unit("percent");
    ask("How did we do this week?")
        .with_dataset("parcels", "Parcels delivered in each week", &weeks())
        .with_figure("week", "Parcels delivered this week", &this_week())
        .with_figure("late", "The share of parcels that came late", &late)
}

#[test]
fn a_model_names_components_of_two_catalogs_and_the_kit_writes_the_catalog_of_each() {
    let kit = kit();
    for streamed in [false, true] {
        let mut page = page(&kit);
        let replies = vec![reply(&week_screen())];
        let drawn = if streamed {
            stream_with(
                &kit.clone().streaming(),
                &mut page,
                &week_drawing(),
                replies,
            )
        } else {
            draw_with(&kit, &mut page, &week_drawing(), replies)
        };
        assert_eq!(drawn.outcomes(), [Outcome::Valid], "streamed: {streamed}");
        let sent = drawn.result.expect("a screen");
        let surface = page.surface("main").expect("the surface");
        assert_eq!(surface.catalog_id(), Some(BASIC));
        for id in ["parcels", "late", "table"] {
            let component = surface.component(id).expect("a component");
            assert_eq!(
                component["@catalogId"], CATALOG_ID,
                "{id}, streamed: {streamed}"
            );
        }
        for id in ["root", "title", "figures"] {
            let component = surface.component(id).expect("a component");
            assert_eq!(component.get("@catalogId"), None, "{id}");
        }
        assert_eq!(surface.data()["app"]["week"]["value"], 48210);
        // Every message that goes out is one that a page with both catalogs takes, in order.
        let mut other = Validator::new(kit.catalogs().to_vec(), ValidationConfig::forma());
        for message in &sent {
            assert_eq!(other.check(message), Ok(()), "{message}");
        }
        assert_eq!(other.complete("main"), Ok(()));
    }
}

#[test]
fn a_model_that_writes_a_catalog_beside_a_component_is_refused_also_when_the_kit_has_it() {
    let mut answer = week_screen();
    answer["components"][5]["@catalogId"] = json!(CATALOG_ID);
    let kit = kit();
    let drawn = draw_with(
        &kit,
        &mut page(&kit),
        &week_drawing(),
        vec![reply(&answer); 3],
    );
    let Err(DrawError::Refused(problems)) = &drawn.result else {
        panic!("{:?}", drawn.result);
    };
    assert_eq!(problems[0].path, "/components/5/@catalogId");
    assert_eq!(
        problems[0].message,
        "\"@catalogId\" is not yours to send. Leave it out."
    );
    assert_eq!(
        drawn.outcomes(),
        vec![Outcome::Refused(vec![ErrorCode::ValidationFailed]); 3]
    );
    // A kit of one catalog says the same of its own catalog's id.
    let alone = ModelKit::new(&basic(), BASIC_TEXT).expect("the Basic Catalog");
    let own = json!({ "components": [{ "id": "root", "component": "Text", "text": "x", "@catalogId": BASIC }] });
    let drawn = draw_with(
        &alone,
        &mut page(&alone),
        &ask("Say x."),
        vec![reply(&own); 3],
    );
    assert!(matches!(drawn.result, Err(DrawError::Refused(_))));
    // And a component of a catalog that the kit lacks is no component, whatever the page has.
    let mut with_data = page(&kit);
    let drawn = draw_with(
        &alone,
        &mut with_data,
        &ask("Draw it."),
        vec![reply(&week_screen()); 3],
    );
    assert!(matches!(drawn.result, Err(DrawError::Refused(_))));
    assert_eq!(with_data.surface_ids().count(), 0);
}

/// A catalog with these components and functions, and instructions that name it.
fn small(id: &str, components: &[&str], functions: Value) -> (Value, &'static str) {
    let component = |name: &&str| {
        let text = json!({ "$ref": "common_types.json#/$defs/DynamicString" });
        let schema = json!({ "type": "object", "properties": { "component": { "const": name }, "text": text } });
        ((*name).to_owned(), schema)
    };
    let components: serde_json::Map<String, Value> = components.iter().map(component).collect();
    let document = json!({ "protocolVersion": "1.0", "catalogId": id, "components": components, "functions": functions });
    let lines: Vec<String> = document["components"]
        .as_object()
        .into_iter()
        .flatten()
        .map(|(name, _)| format!("{name} {{\n  text?: DynamicString  // What {name} says.\n}}\n"))
        .collect();
    let text = format!("# A small catalog\n\nIts \"catalogId\" is {}.\n\n## Types\ntype DynamicString = string | DataBinding | FunctionCall  // Represents a string\ntype Own{} = string\n\n## Components\n\n{}", json!(id), components.len(), lines.join("\n"));
    (document, Box::leak(text.into_boxed_str()))
}

fn function(name: &str, takes: &str) -> Value {
    let arguments = json!({ "type": "object", "properties": { "value": { "type": takes } } });
    json!({ "type": "object", "returnType": "string", "properties": { "@call": { "const": name }, "args": arguments }, "required": ["@call"] })
}

#[test]
fn two_catalogs_with_one_name_for_two_things_are_refused_when_the_kit_is_made() {
    let (one, one_text) = small(
        "urn:one",
        &["Label", "Panel"],
        json!({ "loud": function("loud", "string") }),
    );
    let kit = || ModelKit::new(&one, one_text).expect("a kit");
    let refused = |document: &Value, text: &'static str| {
        let error = kit().with_catalog(document, text).expect_err("a clash");
        (error.path.clone(), error.to_string())
    };

    // The same catalog twice.
    let (path, says) = refused(&one, one_text);
    assert_eq!(path, "/catalogId");
    assert_eq!(says, "/catalogId is \"urn:one\", which the kit has already");

    // A component that both have. The error names it and both catalogs.
    let (two, two_text) = small("urn:two", &["Badge", "Panel"], json!({}));
    let (path, says) = refused(&two, two_text);
    assert_eq!(path, "/components/Panel");
    assert!(
        says.contains("\"urn:one\"") && says.contains("\"urn:two\""),
        "{says}"
    );
    // Also against a catalog that was added, and not only against the first.
    let (three, three_text) = small("urn:three", &["Badge"], json!({}));
    let (four, four_text) = small("urn:four", &["Badge"], json!({}));
    let with_three = kit().with_catalog(&three, three_text).expect("no clash");
    let error = with_three
        .with_catalog(&four, four_text)
        .expect_err("a clash");
    assert_eq!(error.path, "/components/Badge");
    assert!(error.message.contains("\"urn:three\"") && error.message.contains("\"urn:four\""));

    // A function of one name that the two describe differently: a model could not say which it means.
    let (other, other_text) = small(
        "urn:other",
        &["Badge"],
        json!({ "loud": function("loud", "number") }),
    );
    let (path, says) = refused(&other, other_text);
    assert_eq!(path, "/functions/loud");
    assert!(
        says.contains("\"urn:one\"") && says.contains("\"urn:other\""),
        "{says}"
    );
    // Described alike it is one function to a model, and the kit takes both catalogs.
    let (same, same_text) = small(
        "urn:same",
        &["Badge"],
        json!({ "loud": function("loud", "string") }),
    );
    assert!(kit().with_catalog(&same, same_text).is_ok());

    // Described alike in words, and by a definition that each document has of its own.
    let referring = |id: &str, component: &str, inner: Value| {
        let mut loud = function("loud", "string");
        loud["properties"]["args"] = json!({ "$ref": "#/$defs/Args" });
        let (mut document, text) = small(id, &[component], json!({ "loud": loud }));
        document["$defs"] = json!({
            "Args": { "type": "object", "properties": { "value": { "$ref": "#/$defs/Inner" }, "again": { "$ref": "#/$defs/Args" } } },
            "Inner": inner,
        });
        (document, text)
    };
    let string = json!({ "type": "string" });
    let (first, first_text) = referring("urn:first", "Label", string.clone());
    let kit_of_first = || ModelKit::new(&first, first_text).expect("a kit");
    let (alike, alike_text) = referring("urn:alike", "Badge", string);
    assert!(kit_of_first().with_catalog(&alike, alike_text).is_ok());
    let (unlike, unlike_text) = referring("urn:unlike", "Badge", json!({ "type": "number" }));
    let error = kit_of_first()
        .with_catalog(&unlike, unlike_text)
        .expect_err("a clash two references away");
    assert_eq!(error.path, "/functions/loud");

    // Instructions of another catalog, as for the first one.
    let error = kit()
        .with_catalog(&three, four_text)
        .expect_err("other instructions");
    assert_eq!(error.path, "/catalogId");
}

#[test]
fn the_order_in_which_a_kit_is_put_together_does_not_change_what_a_model_is_told() {
    let (one, one_text) = small(
        "urn:one",
        &["Label"],
        json!({ "loud": function("loud", "string") }),
    );
    let (two, two_text) = small(
        "urn:two",
        &["Badge"],
        json!({ "soft": function("soft", "string") }),
    );
    let (three, three_text) = small("urn:three", &["Chip"], json!({}));
    let told = |kit: &ModelKit| {
        let drawn = draw_with(kit, &mut page(kit), &ask("Draw."), Vec::new());
        assert!(drawn.result.is_err(), "nothing is recorded");
        (drawn.told().remove(0), json!(kit.tools()))
    };
    let new = || ModelKit::new(&one, one_text).expect("a kit");
    let two_then_three = new()
        .with("Keep it short.")
        .with_catalog(&two, two_text)
        .and_then(|kit| kit.streaming().with_catalog(&three, three_text))
        .expect("three catalogs")
        .whole_schema();
    let three_then_two = new()
        .whole_schema()
        .with_catalog(&three, three_text)
        .and_then(|kit| kit.with_catalog(&two, two_text))
        .expect("three catalogs")
        .with("Keep it short.")
        .streaming();
    assert_eq!(told(&two_then_three), told(&three_then_two));
    let ids: Vec<&str> = two_then_three.catalogs().iter().map(|it| it.id()).collect();
    assert_eq!(
        ids,
        ["urn:one", "urn:three", "urn:two"],
        "the surface's, then by id"
    );
    assert_eq!(two_then_three.catalog().id(), "urn:one");

    // The application's words stand last, and the order of the screen before the catalogs.
    let (all, _) = told(&three_then_two);
    let system = all
        .split_once("\n{\"description\"")
        .expect("the tool behind the system text")
        .0;
    let order = system.find("\n## Order\n").expect("the order");
    let first = system.find("# A small catalog").expect("a catalog");
    let more = system
        .find("# More catalogs")
        .expect("the sentence about several");
    assert!(order < first && first < more);
    assert!(system.ends_with("\nKeep it short."), "{system}");
    // Other words are other text.
    assert_ne!(
        told(&new().with("Be brief.")).0,
        told(&new().with("Keep it short.")).0
    );
}

#[test]
fn a_kit_of_one_catalog_tells_a_model_what_it_told_before_and_a_second_catalog_only_adds() {
    let alone = ModelKit::new(&basic(), BASIC_TEXT).expect("the Basic Catalog");
    let system = |kit: &ModelKit| {
        let drawn = draw_with(kit, &mut page(kit), &ask("Draw."), Vec::new());
        drawn.asked[0].system.clone()
    };
    assert_eq!(system(&alone), format!("{RULES}\n{BASIC_TEXT}"));
    assert_eq!(alone.catalogs().len(), 1);
    assert!(Arc::ptr_eq(alone.catalog(), &alone.catalogs()[0]));

    let both = system(&kit());
    let before = format!("{RULES}\n{BASIC_TEXT}{SEVERAL}\n");
    let added = both
        .strip_prefix(&before)
        .expect("the text of one catalog, and then more");
    // A type that the Basic Catalog's text has in the same words is not written a second time.
    for known in [
        "type DynamicString = ",
        "type Action = {",
        "type FunctionCall = ",
        "type DataBinding = {",
        "userMessage?: DynamicString",
    ] {
        assert!(
            DATA_TEXT.contains(known) && !added.contains(known),
            "{known}"
        );
    }
    // Everything else of the second catalog's text stands as it was generated.
    let own = DATA_TEXT.find("type Dataset = {").expect("its own type");
    let head = DATA_TEXT.find("## Types\n").expect("its types") + "## Types\n".len();
    // Nothing stands behind it: a Figure and a Table take the `weight` that every component of the first takes.
    assert_eq!(
        added,
        format!("{}{}", &DATA_TEXT[..head], &DATA_TEXT[own..])
    );
    assert_eq!(added.matches("  weight?: Weight\n").count(), 2);
    assert!(
        added.len() + 1_400 < DATA_TEXT.len(),
        "{} of {}",
        added.len(),
        DATA_TEXT.len()
    );

    // The schema of the tool names the components of both, in the order of their names.
    let names = kit().tools()[0].parameters["$defs"]["Component"]["properties"]["component"]
        ["enum"]
        .clone();
    let names: Vec<&str> = names
        .as_array()
        .expect("names")
        .iter()
        .filter_map(Value::as_str)
        .collect();
    assert_eq!(names.len(), 20);
    assert!(names.contains(&"Figure") && names.contains(&"Table") && names.is_sorted());
    assert_eq!(
        alone.tools()[0].parameters["$defs"]["Component"]["properties"]["component"]["enum"]
            .as_array()
            .map(Vec::len),
        Some(18)
    );
}

/// "The type of that name above" is the nearest one above. So a type is left out only when that one says the same,
/// with the types that it names.
#[test]
fn a_type_is_left_out_only_when_the_last_one_of_its_name_says_the_same() {
    let catalog = |id: &str, component: &str, types: &str| -> (Value, &'static str) {
        let (document, _) = small(id, &[component], json!({}));
        let text = format!(
            "Its \"catalogId\" is {}.\n\n## Types\n{types}\n## Components\n\n{component} {{}}\n",
            json!(id)
        );
        (document, Box::leak(text.into_boxed_str()))
    };
    let told = |catalogs: &[(Value, &'static str)]| {
        let mut kit = ModelKit::new(&catalogs[0].0, catalogs[0].1).expect("a kit");
        for (document, text) in &catalogs[1..] {
            kit = kit.with_catalog(document, text).expect("a further catalog");
        }
        let drawn = draw_with(&kit, &mut page(&kit), &ask("Draw."), Vec::new());
        let system = drawn.asked[0].system.clone();
        let from = system.find("Its \"catalogId\"").expect("the first catalog");
        let lines = system[from..]
            .lines()
            .filter(|line| line.starts_with("type "));
        lines.map(str::to_owned).collect::<Vec<_>>()
    };
    let (plain, good) = (
        "type Tone = \"plain\" | \"loud\"\n",
        "type Tone = \"good\" | \"bad\"\n",
    );
    let marks = "type Mark = { tone: Tone }\n";
    let lines = |types: &[&str]| -> Vec<String> {
        types.iter().map(|it| it.trim_end().to_owned()).collect()
    };
    // The one in between says something else, so the third is written again.
    let three = [
        catalog("urn:a", "Label", plain),
        catalog("urn:b", "Badge", good),
        catalog("urn:c", "Chip", plain),
    ];
    assert_eq!(told(&three), lines(&[plain, good, plain]));
    // Said again in the same words right after, it is not.
    let three = [
        catalog("urn:a", "Label", plain),
        catalog("urn:b", "Badge", good),
        catalog("urn:c", "Chip", good),
    ];
    assert_eq!(told(&three), lines(&[plain, good]));
    // A type in the same words that names another one says what that one says.
    let both = |tone: &str| format!("{marks}{tone}");
    let three = [
        catalog("urn:a", "Label", &both(plain)),
        catalog("urn:b", "Badge", good),
        catalog("urn:c", "Chip", &both(good)),
    ];
    assert_eq!(told(&three), lines(&[marks, plain, good, marks]));
    let two = [
        catalog("urn:a", "Label", &both(plain)),
        catalog("urn:b", "Badge", &both(plain)),
    ];
    assert_eq!(told(&two), lines(&[marks, plain]));
}

/// Every component of the Basic Catalog takes `weight`, and two of three models wrote it for a component of another
/// catalog too, in most of their answers, until the kit said that this one does not take it.
#[test]
fn a_model_is_told_which_setting_of_every_component_of_the_first_catalog_the_second_lacks() {
    let system = |kit: &ModelKit| {
        let drawn = draw_with(kit, &mut page(kit), &ask("Draw."), Vec::new());
        drawn.asked[0].system.clone()
    };
    let text = json!({ "$ref": "common_types.json#/$defs/DynamicString" });
    let catalog = |id: &str, components: &[(&str, &[&str])]| -> (Value, &'static str) {
        let component = |(name, settings): &(&str, &[&str])| {
            let mut properties = json!({ "component": { "const": name } });
            for setting in *settings {
                properties[*setting] = text.clone();
            }
            (
                (*name).to_owned(),
                json!({ "type": "object", "properties": properties, "unevaluatedProperties": false }),
            )
        };
        let components: serde_json::Map<String, Value> = components.iter().map(component).collect();
        let document =
            json!({ "protocolVersion": "1.0", "catalogId": id, "components": components });
        (
            document,
            Box::leak(format!("Its \"catalogId\" is {}.\n", json!(id)).into_boxed_str()),
        )
    };
    let kit_of = |first: &(Value, &'static str), second: &(Value, &'static str)| {
        let kit =
            ModelKit::new(&first.0, first.1).and_then(|kit| kit.with_catalog(&second.0, second.1));
        kit.expect("two catalogs")
    };
    let first = catalog(
        "urn:first",
        &[
            ("Box", &["text", "tone", "size"]),
            ("Line", &["tone", "size"]),
        ],
    );
    let second = catalog(
        "urn:second",
        &[
            ("Badge", &["text", "tone"]),
            ("Chip", &["size"]),
            ("Dot", &[]),
        ],
    );
    let told = system(&kit_of(&first, &second));
    assert!(
        told.ends_with(
            "Its \"catalogId\" is \"urn:second\".\n\
             Unlike the components of the first catalog above, Badge and Dot take no `size`.\n\
             Unlike the components of the first catalog above, Chip and Dot take no `tone`.\n"
        ),
        "{told}"
    );
    assert!(
        !told.contains("no `text`"),
        "one component of the first catalog has no text either"
    );
    // One component is named alone, and a catalog that takes every such setting is told nothing.
    let third = catalog(
        "urn:third",
        &[("Tag", &["tone"]), ("Pill", &["tone", "size"])],
    );
    assert!(system(&kit_of(&first, &third))
        .ends_with("Unlike the components of the first catalog above, Tag takes no `size`.\n"));
    let fourth = catalog("urn:fourth", &[("Pill", &["tone", "size", "more"])]);
    assert!(system(&kit_of(&first, &fourth)).ends_with("Its \"catalogId\" is \"urn:fourth\".\n"));
    // The settings of a catalog's only component are not those of every component, and nothing is said.
    let alone = catalog("urn:alone", &[("Only", &["tone", "size"])]);
    assert!(!system(&kit_of(&alone, &second)).contains("Unlike"));
    // The other way round nothing is lacking: no setting is on every component of Forma Data.
    let other_way =
        ModelKit::new(&data(), DATA_TEXT).and_then(|kit| kit.with_catalog(&basic(), BASIC_TEXT));
    assert!(!system(&other_way.expect("two catalogs")).contains("Unlike"));
    // And the workshop's components have nothing in common that a figure lacks.
    let workshop = ModelKit::new(&workshop(), WORKSHOP_TEXT)
        .and_then(|kit| kit.with_catalog(&data(), DATA_TEXT));
    assert!(!system(&workshop.expect("two catalogs")).contains("Unlike"));
    assert!(!system(&kit()).contains("Unlike"));
    // A figure without the `weight` of the Basic Catalog would be named.
    let mut without = data();
    let figure = &mut without["components"]["Figure"]["properties"];
    let taken = figure.as_object_mut().and_then(|it| it.remove("weight"));
    assert!(taken.is_some());
    let kit =
        ModelKit::new(&basic(), BASIC_TEXT).and_then(|kit| kit.with_catalog(&without, DATA_TEXT));
    assert!(system(&kit.expect("two catalogs")).ends_with(
        "Unlike the components of the first catalog above, Figure takes no `weight`.\n"
    ));
}

#[test]
fn the_whole_schema_of_two_catalogs_keeps_their_types_apart_and_every_reference_leads_somewhere() {
    // Both catalogs have a type `Tone`, and they are not the same.
    let tone = |values: Value| json!({ "type": "string", "enum": values });
    let with_tone = |id: &str, name: &str, values: Value| {
        let (mut document, text) = small(id, &[name], json!({}));
        // `Mark` is the same in both, and says something else in each: it refers to `Tone`.
        let mark =
            json!({ "type": "object", "properties": { "tone": { "$ref": "#/$defs/Tone" } } });
        document["$defs"] = json!({ "Tone": tone(values), "Mark": mark });
        document["components"][name]["properties"]["tone"] = json!({ "$ref": "#/$defs/Tone" });
        document["components"][name]["properties"]["mark"] = json!({ "$ref": "#/$defs/Mark" });
        (document, text)
    };
    let (one, one_text) = with_tone("urn:one", "Label", json!(["plain", "loud"]));
    let (two, two_text) = with_tone("urn:two", "Badge", json!(["good", "bad"]));
    let kit = ModelKit::new(&one, one_text).and_then(|kit| kit.with_catalog(&two, two_text));
    let kit = kit.expect("two catalogs").whole_schema();
    for tool in kit.tools() {
        let schema = &tool.parameters;
        let members = schema["$defs"]["Component"]["anyOf"]
            .as_array()
            .expect("a union");
        let follow = |value: &Value| {
            let reference = value["$ref"].as_str().expect("a reference");
            let place = reference.trim_start_matches('#');
            schema.pointer(place).expect("it leads somewhere").clone()
        };
        for (name, values) in [
            ("Label", json!(["plain", "loud"])),
            ("Badge", json!(["good", "bad"])),
        ] {
            let member = members
                .iter()
                .find(|it| it["properties"]["component"]["const"] == name);
            let settings = &member.expect("the component")["properties"];
            assert_eq!(follow(&settings["tone"])["enum"], values, "{name}");
            let mark = follow(&settings["mark"]);
            assert_eq!(
                follow(&mark["properties"]["tone"])["enum"],
                values,
                "the mark of {name}"
            );
        }
        let written = schema.to_string();
        for reference in written.split("\"$ref\":\"#/$defs/").skip(1) {
            let name = reference.split('"').next().unwrap_or_default();
            assert!(schema["$defs"].get(name).is_some(), "{name}");
        }
    }
    // With the Basic Catalog and Forma Data: every component of both, each with its settings.
    let whole = self::kit().whole_schema();
    let schema = &whole.tools()[0].parameters;
    let members = schema["$defs"]["Component"]["anyOf"]
        .as_array()
        .expect("a union");
    assert_eq!(members.len(), 20);
    let table = members
        .iter()
        .find(|it| it["properties"]["component"]["const"] == "Table")
        .expect("the Table");
    assert_eq!(
        table["required"],
        json!(["component", "data", "id", "title"])
    );
    assert_eq!(table["properties"].get("@catalogId"), None);
    let written = schema.to_string();
    for reference in written.split("\"$ref\":\"#/$defs/").skip(1) {
        let name = reference.split('"').next().unwrap_or_default();
        assert!(schema["$defs"].get(name).is_some(), "{name}");
    }
}

/// The catalogs of `spec/agent-ui/corpus/validation/catalogs.json` as a kit: `screen` for the surface, and `more`.
fn corpus_kit(table: &Value) -> ModelKit {
    let text = |name: &str| -> &'static str {
        let id = &table["catalogs"][name]["catalogId"];
        Box::leak(format!("Its \"catalogId\" is {id}.\n").into_boxed_str())
    };
    let kit = ModelKit::new(&table["catalogs"]["screen"], text("screen")).expect("the first");
    kit.with_catalog(&table["catalogs"]["more"], text("more"))
        .expect("the second")
}

/// `packages/a2ui/tests/validation/corpus.test.ts` holds the page to the same file, and `tests/corpus.rs` the
/// `Validator`: each message there is what the kit writes here from a model's answer, and gets the same verdict.
#[test]
fn the_kit_and_the_page_agree_on_every_case_of_two_catalogs() {
    let table = json_of("spec/agent-ui/corpus/validation/catalogs.json");
    let kit = corpus_kit(&table);
    let (mut written, mut refused) = (0, 0);
    for case in table["cases"].as_array().expect("cases") {
        let name = case["name"].as_str().expect("a name");
        let mut page = Validator::new(kit.catalogs().to_vec(), ValidationConfig::outgoing());
        let steps = case["messages"].as_array().expect("messages").iter();
        let steps = steps.zip(case["answers"].as_array().expect("answers"));
        for (index, ((message, answer), verdict)) in steps
            .zip(case["strict"].as_array().expect("verdicts"))
            .enumerate()
        {
            if answer.is_null() {
                // A message that no kit writes. The page refuses it all the same, and the surface stays.
                assert!(
                    !verdict.is_null(),
                    "{name}, {index}: what a kit does not write is refused"
                );
                continue;
            }
            let drawing = Drawing::new("s", vec![Message::User("Draw it.".to_owned())]);
            let drawn = draw_with(&kit, &mut page, &drawing, vec![reply(answer); 3]);
            match (verdict["code"].as_str(), drawn.result) {
                (None, Ok(sent)) => {
                    assert_eq!(sent, std::slice::from_ref(message), "{name}, {index}");
                    written += 1;
                }
                (Some(code), Err(DrawError::Refused(problems))) => {
                    assert_eq!(json!(problems[0].code), code, "{name}, {index}");
                    refused += 1;
                }
                (verdict, result) => {
                    panic!("{name}, {index}: the page says {verdict:?}, and the kit {result:?}")
                }
            }
        }
    }
    assert!(
        written >= 12 && refused >= 5,
        "{written} written, {refused} refused"
    );
}

#[test]
fn a_report_about_a_component_of_the_second_catalog_quotes_that_catalogs_instructions() {
    let mut wrong = week_screen();
    wrong["components"][5]["title"] = json!(7);
    let kit = kit();
    let replies = vec![reply(&wrong), reply(&week_screen())];
    let drawn = draw_with(&kit, &mut page(&kit), &week_drawing(), replies);
    assert_eq!(
        drawn.outcomes(),
        [
            Outcome::Refused(vec![ErrorCode::ValidationFailed]),
            Outcome::Valid
        ]
    );
    let Some(Message::User(report)) = drawn.asked[1].messages.last() else {
        panic!("a report");
    };
    assert!(report.contains("- /components/5/title: "), "{report}");
    assert!(
        report.contains("  Expected: title: DynamicString  // What is shown, in a few words."),
        "{report}"
    );
}

#[test]
fn a_page_that_lacks_a_catalog_of_the_kit_is_said_before_a_model_is_asked() {
    let kit = kit();
    let only_basic = || Validator::new(vec![kit.catalog().clone()], ValidationConfig::outgoing());
    let mut shown = only_basic();
    let hello = json!({ "version": "1.0", "createSurface": { "surfaceId": "main", "catalogId": BASIC,
        "components": [{ "id": "root", "component": "Text", "text": "Hello" }] } });
    assert_eq!(shown.check(&hello), Ok(()));
    for (mut page, streamed) in [(only_basic(), false), (shown, false), (only_basic(), true)] {
        let before = page.surface_ids().count();
        let replies = vec![reply(&week_screen())];
        let drawn = if streamed {
            stream_with(&kit, &mut page, &week_drawing(), replies)
        } else {
            draw_with(&kit, &mut page, &week_drawing(), replies)
        };
        let Err(DrawError::Application(problems)) = &drawn.result else {
            panic!("{:?}", drawn.result);
        };
        assert_eq!(problems[0].code, ErrorCode::CatalogNotFound);
        assert!(
            problems[0].message.contains(&format!("{CATALOG_ID:?}")),
            "{}",
            problems[0].message
        );
        assert_eq!((drawn.asked.len(), drawn.attempts.len()), (0, 0));
        assert_eq!(page.surface_ids().count(), before);
    }
}

#[test]
fn a_table_and_figures_are_placed_beside_the_data_and_each_is_told_in_one_line() {
    let kit = kit();
    let mut page = page(&kit);
    let drawing = week_drawing().with_data(json!({ "depot": "Northgate", "open": 3 }));
    let drawn = draw_with(&kit, &mut page, &drawing, vec![reply(&week_screen())]);
    assert_eq!(
        drawn.said(),
        "No screen is up yet. Draw a new one.\
         \nThe application's data under \"/app\" has this shape:\n{depot: string; open: number}\
         \nThe application placed these under \"/app\". Bind to the path of one, and never write its rows or its numbers yourself:\
         \n/app/late: Figure, \"The share of parcels that came late\". Unit \"percent\". No number of the period before\
         \n/app/parcels: Dataset, \"Parcels delivered in each week\". 2 rows. \"Week of\" (date, ascending), \"Parcels\" (number)\
         \n/app/week: Figure, \"Parcels delivered this week\". No unit. With the number of the period before, \"week 49\""
    );
    let sent = drawn.result.expect("a screen");
    assert_eq!(sent.len(), 1);
    let app = &sent[0]["createSurface"]["dataModel"]["app"];
    assert_eq!(app["depot"], "Northgate");
    assert_eq!(app["parcels"], weeks().placed());
    assert_eq!(app["week"], this_week().placed());
    assert_eq!(app["late"], json!({ "value": 2.1, "unit": "percent" }));

    // A table that is cut says so, so that a model does not take a part for the whole.
    let records: Vec<Value> = (0..12_400)
        .map(|at| json!({ "id": format!("P-{at}"), "weight": at }))
        .collect();
    let columns = [
        Column::text("id", "Parcel"),
        Column::number("weight", "Weight").unit("kg"),
    ];
    let cut = Dataset::from_records(columns, &records).expect("a table");
    let drawing = ask("Which parcels?").with_dataset("all", "Every parcel of today", &cut);
    let drawn = draw_with(&kit, &mut self::page(&kit), &drawing, Vec::new());
    assert!(
        drawn.said().ends_with("\n/app/all: Dataset, \"Every parcel of today\". 200 of 12,400 rows. \"Parcel\" (text), \"Weight\" (number, \"kg\")"),
        "{}",
        drawn.said()
    );
}

/// A table and a figure whose every cell and number has a mark that stands nowhere else.
fn marked() -> (Dataset, Figure, Vec<String>) {
    let records: Vec<Value> = (0..40)
        .map(|at| json!({ "id": format!("KEY{at}MARK"), "who": format!("NAME{at}MARK"), "note": format!("CELL{at}MARK"), "sum": 7_700_000 + at, "day": format!("19{at:02}-07-07") }))
        .collect();
    let columns = [
        Column::text("who", "Customer"),
        Column::text("note", "Note"),
        Column::number("sum", "Sum").unit("EUR"),
        Column::date("day", "Day"),
    ];
    let table = Dataset::from_keyed_records("id", columns, &records).expect("a table");
    let table = table.first(30).expect("thirty rows");
    let figure = Figure::new(8_800_001).and_then(|figure| figure.previous(8_800_002));
    let figure = figure
        .expect("a figure")
        .text("TEXT0MARK of 8800003")
        .period("last week")
        .unit("EUR");
    let mut marks: Vec<String> = Vec::new();
    for row in table.placed()["rows"].as_array().expect("rows") {
        marks.extend([&row["key"], &row["name"]].map(|it| it.as_str().expect("a text").to_owned()));
        for cell in row["cells"].as_array().expect("cells") {
            marks.extend(cell.get("text").and_then(Value::as_str).map(str::to_owned));
            marks.extend(cell.get("value").map(Value::to_string));
        }
    }
    marks.extend(["8800001", "8800002", "8800003", "TEXT0MARK"].map(str::to_owned));
    assert_eq!(
        marks.len(),
        30 * 5 + 4,
        "a mark for every cell, key and number"
    );
    let mut once = marks.clone();
    once.sort_unstable();
    once.dedup();
    assert_eq!(once.len(), marks.len(), "and each stands for one cell");
    (table, figure, marks)
}

/// A screen with the marked table and figure, and a change to it.
fn marked_screen() -> Value {
    json!({ "components": [
        { "id": "root", "component": "Column", "children": ["sum", "table"] },
        { "id": "sum", "component": "Figure", "label": "Open sum", "figure": { "@path": "/app/sum" } },
        { "id": "table", "component": "Table", "title": "Customers", "data": { "@path": "/app/customers" } }
    ] })
}

#[test]
fn no_cell_of_a_table_is_told_at_first_in_a_repair_or_when_the_screen_is_changed_later() {
    let (table, figure, marks) = marked();
    let place = |drawing: Drawing| {
        drawing
            .with_dataset("customers", "Open invoices by customer", &table)
            .with_figure("sum", "All that is open", &figure)
    };
    // Wrong in a setting, in a binding into the table, and in the tree: each is reported in its own words.
    let mut wrong_setting = marked_screen();
    wrong_setting["components"][2]["data"] = json!({ "@path": "/app/customers/rows/0/cells/9" });
    let mut wrong_kind = marked_screen();
    wrong_kind["components"][1]["figure"] = json!({ "value": "many" });
    let mut wrong_tree = marked_screen();
    wrong_tree["components"][0]["children"] = json!(["sum", "table", "gone"]);
    let change = json!({ "components": [{ "id": "sum", "component": "Figure", "label": "Still open", "figure": { "@path": "/app/sum" } }] });
    let mut wrong_change = change.clone();
    wrong_change["components"][0]["figure"] = json!({ "@path": "/app/customers/rows/99/name" });

    let kit = kit();
    for streamed in [false, true] {
        let draw = |page: &mut Validator, drawing: &Drawing, replies: Vec<Reply>| {
            if streamed {
                stream_with(&kit.clone().streaming(), page, drawing, replies)
            } else {
                draw_with(&kit, page, drawing, replies)
            }
        };
        let mut page = page(&kit);
        let mut told = Vec::new();
        // A new screen, after two repairs.
        let replies = vec![
            reply(&wrong_setting),
            reply(&wrong_kind),
            reply(&marked_screen()),
        ];
        let drawn = draw(&mut page, &place(ask("What is open?")), replies);
        assert_eq!(drawn.outcomes().last(), Some(&Outcome::Valid));
        assert_eq!(drawn.asked.len(), 3);
        told.extend(drawn.told());
        // A drawing that ends refused.
        let drawn = draw(
            &mut page.clone(),
            &place(ask("What is open?")),
            vec![reply(&wrong_tree); 3],
        );
        assert!(drawn.result.is_err());
        told.extend(drawn.told());
        // The screen is changed later: with the data placed again, and without, each with a repair.
        for drawing in [
            place(ask("Call it 'Still open'.")),
            ask("Call it 'Still open'."),
        ] {
            let drawn = draw(
                &mut page,
                &drawing,
                vec![reply(&wrong_change), reply(&change)],
            );
            assert_eq!(
                drawn.outcomes().last(),
                Some(&Outcome::Valid),
                "streamed: {streamed}"
            );
            assert_eq!(drawn.asked.len(), 2);
            told.extend(drawn.told());
        }
        assert_eq!(told.len(), 10);
        // The page has every cell, and a model was told none.
        let sent = page
            .surface("main")
            .expect("the surface")
            .data()
            .to_string();
        for mark in &marks {
            assert!(sent.contains(mark.as_str()), "the page lacks {mark}");
            for (call, text) in told.iter().enumerate() {
                assert!(
                    !text.contains(mark.as_str()),
                    "call {call} tells {mark}, streamed: {streamed}"
                );
            }
        }
        // It was told the headings, in every first call.
        assert!(told[0].contains(
            "\"Customer\" (text), \"Note\" (text), \"Sum\" (number, \"EUR\"), \"Day\" (date)"
        ));
        assert!(told[0].contains("30 of 40 rows"));
    }
}

#[test]
fn a_change_without_the_data_placed_again_tells_what_the_page_still_has() {
    let kit = kit();
    let mut page = page(&kit);
    let drawing = week_drawing().with_data(json!({ "open": 3 }));
    let drawn = draw_with(&kit, &mut page, &drawing, vec![reply(&week_screen())]);
    assert!(drawn.result.is_ok());

    // Nothing is placed: the data stays on the page, and the model is told the same lines without their sentences.
    let change =
        json!({ "components": [{ "id": "title", "component": "Text", "text": "## Week 50" }] });
    let drawn = draw_with(
        &kit,
        &mut page,
        &ask("Call it Week 50."),
        vec![reply(&change)],
    );
    assert_eq!(
        drawn.result.as_ref().map(Vec::len),
        Ok(1),
        "only the components go out"
    );
    let said = drawn.said();
    assert!(
        said.starts_with("A screen is up. Change it. Its components:\n"),
        "{said}"
    );
    assert!(
        said.ends_with(
            "\nThe application's data under \"/app\" has this shape:\n{open: number}\
             \nThe application placed these under \"/app\". Bind to the path of one, and never write its rows or its numbers yourself:\
             \n/app/late: Figure. Unit \"percent\". No number of the period before\
             \n/app/parcels: Dataset. 2 rows. \"Week of\" (date, ascending), \"Parcels\" (number)\
             \n/app/week: Figure. No unit. With the number of the period before, \"week 49\""
        ),
        "{said}"
    );
    assert!(!said.contains("48210") && !said.contains("45310") && !said.contains("2026-12-07"));
    // The screen is told as a model writes one: without the catalogs that the kit wrote. So a model that copies a
    // component whole, as it is asked to, is not refused for it.
    assert!(said.contains(r#"{"component":"Table","data":{"@path":"/app/parcels"},"id":"table","title":"Parcels by week"}"#), "{said}");
    assert!(!said.contains("catalogId"), "{said}");
    let copied = json!({ "components": [{ "id": "table", "component": "Table", "title": "By week", "data": { "@path": "/app/parcels" } }] });
    let drawn = draw_with(
        &kit,
        &mut page,
        &ask("Call the table 'By week'."),
        vec![reply(&copied)],
    );
    assert_eq!(drawn.outcomes(), [Outcome::Valid]);
    assert_eq!(
        page.surface("main")
            .expect("the surface")
            .component("table")
            .expect("the table")["@catalogId"],
        CATALOG_ID
    );

    // What one drawing places is all that stands under `/app` afterwards.
    let only = ask("Only the late ones.").with_figure(
        "late",
        "Late parcels",
        &Figure::new(3).expect("a figure"),
    );
    let leaves_out = json!({ "components": [{ "id": "root", "component": "Figure", "label": "Late", "figure": { "@path": "/app/late" } }] });
    let drawn = draw_with(&kit, &mut page, &only, vec![reply(&leaves_out)]);
    assert!(drawn.result.is_ok(), "{:?}", drawn.result);
    assert_eq!(
        page.surface("main").expect("the surface").data()["app"],
        json!({ "late": { "value": 3 } })
    );
    let said = drawn.said();
    assert!(
        said.ends_with("yourself:\n/app/late: Figure, \"Late parcels\". No unit. No number of the period before"),
        "{said}"
    );
    assert!(
        !said.contains("has this shape") && !said.contains("/app/week:"),
        "{said}"
    );
}

/// Through `draw`, and through `stream`.
fn both_ways(kit: &ModelKit, page: &Validator, drawing: &Drawing, replies: &[Reply]) -> [Drawn; 2] {
    let page = || page.clone();
    let streaming = kit.clone().streaming();
    [
        draw_with(kit, &mut page(), drawing, replies.to_vec()),
        stream_with(&streaming, &mut page(), drawing, replies.to_vec()),
    ]
}

#[test]
fn a_refused_attempt_names_the_component_and_the_setting_and_nothing_that_a_model_wrote() {
    let kit = kit();
    let table = |more: Value| {
        let mut table = json!({ "id": "MARK", "component": "Table", "title": "MARK", "data": { "@path": "/app/parcels" } });
        for (name, value) in more.as_object().expect("settings") {
            table[name] = value.clone();
        }
        let root = json!({ "id": "root", "component": "Column", "children": ["MARK"] });
        json!({ "components": [root, table], "dataModel": { "MARK": "MARK" } })
    };
    let unknown = "a component that no catalog has";
    let cases = [
        (
            table(json!({ "title": { "MARK": "MARK" } })),
            Some("Table.title"),
        ),
        (
            table(json!({ "title": { "@call": "MARK", "args": {} } })),
            Some("Table.title"),
        ),
        (
            table(json!({ "data": { "@path": "/app/MARK" } })),
            Some("Table.data"),
        ),
        (
            table(
                json!({ "title": { "@call": "formatString", "args": { "value": "All ${/app/MARK}" } } }),
            ),
            Some("Table.title"),
        ),
        (
            table(
                json!({ "data": { "columns": [{ "key": "MARK", "label": "MARK", "kind": "MARK" }], "rows": [] } }),
            ),
            Some("Table.data"),
        ),
        (
            table(json!({ "MARK": "MARK" })),
            Some("a setting that Table does not take"),
        ),
        (table(json!({ "component": "MARK" })), Some(unknown)),
        (
            table(json!({ "component": { "MARK": "MARK" } })),
            Some(unknown),
        ),
        // The screen as a whole: the component is named by its id alone.
        (
            json!({ "components": [{ "id": "root", "component": "Column", "children": ["MARK"] }] }),
            Some("Column"),
        ),
        (
            json!({ "components": [], "dataModel": { "app": "MARK" } }),
            None,
        ),
        (json!({ "MARK": "MARK" }), None),
    ];
    for (answer, place) in cases {
        let replies = vec![reply(&answer); 3];
        for drawn in both_ways(&kit, &page(&kit), &week_drawing(), &replies) {
            assert!(drawn.result.is_err(), "{answer}");
            assert_eq!(drawn.attempts.len(), 3);
            for attempt in &drawn.attempts {
                assert_eq!(attempt.place.as_deref(), place, "{answer}");
                let line = attempt.to_string();
                assert!(
                    !line.contains("MARK") && !format!("{attempt:?}").contains("MARK"),
                    "{line}"
                );
                let within = place.map_or("], 100 tokens in".to_owned(), |it| {
                    format!("] in {it}, 100 tokens in")
                });
                assert!(
                    line.starts_with("refused [\"") && line.contains(&within),
                    "{line}"
                );
            }
        }
    }
}

#[test]
fn a_drawing_that_takes_away_data_the_screen_still_shows_is_valid_and_its_attempt_says_so() {
    let kit = kit();
    let mut shown = page(&kit);
    let drawn = draw_with(
        &kit,
        &mut shown,
        &week_drawing(),
        vec![reply(&week_screen())],
    );
    assert_eq!(drawn.attempts[0].without_data, [""; 0]);
    assert_eq!(
        drawn.attempts[0].to_string(),
        "valid, 100 tokens in, 10 out"
    );

    // One figure more, and the table and the other figure of the screen are not placed again.
    let more = ask("And the open ones?")
        .with_figure("open", "Parcels on their way", &this_week())
        .with_figure("late", "The share that came late", &this_week());
    let figure = json!({ "id": "open", "component": "Figure", "label": "Open", "figure": { "@path": "/app/open" } });
    let row =
        json!({ "id": "figures", "component": "Row", "children": ["parcels", "late", "open"] });
    let answer = [reply(&json!({ "components": [figure, row] }))];
    for drawn in both_ways(&kit, &shown, &more, &answer) {
        assert_eq!(drawn.outcomes(), [Outcome::Valid]);
        assert_eq!(
            drawn.attempts[0].without_data,
            ["Figure.figure \"/app/week\"", "Table.data \"/app/parcels\""]
        );
        assert_eq!(
            drawn.attempts[0].to_string(),
            "valid, without data: Figure.figure \"/app/week\"; Table.data \"/app/parcels\", 100 tokens in, 10 out"
        );
        assert!(!drawn.told()[0].contains("without data"));
    }

    // What the screen does not show any more misses nothing, also when it is still on the surface.
    let root = json!({ "id": "root", "component": "Column", "children": ["late"] });
    let answer = [reply(&json!({ "components": [root] }))];
    for drawn in both_ways(&kit, &shown, &more, &answer) {
        assert_eq!(drawn.outcomes(), [Outcome::Valid]);
        assert_eq!(drawn.attempts[0].without_data, [""; 0]);
    }
}

#[test]
fn what_is_without_data_is_named_as_the_application_placed_it_and_with_nothing_below_it() {
    let kit = kit();
    let mut shown = page(&kit);
    let name = "open\u{2028}now/~";
    let data = json!({ (name): [{ "who": "PERSON" }], "all": 1, "bare": 2 });
    let first = ask("Who is on the way?").with_data(data);
    let screen = json!({ "components": [
        { "id": "root", "component": "Column", "children": ["who", "said", "all", "bare", "bare_text"] },
        { "id": "who", "component": "Text", "text": { "@path": "/app/open\u{2028}now~1~0/0/who" } },
        { "id": "said", "component": "Text", "text": "${/app/literal}", "@accessibility": { "label": { "@path": "/app/open\u{2028}now~1~0/0/who" } } },
        { "id": "all", "component": "Text", "text": { "@call": "formatString", "args": { "value": "${/app/all} in all" } } },
        // Without the first slash a path is not looked at, and the documentation says so.
        { "id": "bare", "component": "Text", "text": { "@path": "app/bare" } },
        { "id": "bare_text", "component": "Text", "text": { "@call": "formatString", "args": { "value": "${app/bare}" } } }
    ] });
    let drawn = draw_with(&kit, &mut shown, &first, vec![reply(&screen)]);
    assert_eq!(drawn.outcomes(), [Outcome::Valid], "{:?}", drawn.result);
    // What the model changes has nothing to do with the data that is gone.
    let change = json!({ "components": [
        { "id": "root", "component": "Column", "children": ["all", "said", "who", "bare", "bare_text"] }
    ] });
    let drawn = draw_with(
        &kit,
        &mut shown,
        &ask("Change it.").with_data(json!({ "other": 1 })),
        vec![reply(&change)],
    );
    assert_eq!(
        drawn.attempts[0].to_string(),
        "valid, without data: Text.@accessibility \"/app/open\\u2028now~1~0\"; Text.text \"/app/all\"; Text.text \"/app/open\\u2028now~1~0\", 100 tokens in, 10 out"
    );
}

/// A page may hold what the application wrote itself, with all that the standard allows beside a component.
#[test]
fn what_a_model_may_not_write_is_not_shown_to_it_on_a_screen_that_the_application_wrote() {
    let alone = ModelKit::new(&basic(), BASIC_TEXT).expect("the Basic Catalog");
    for kit in [alone, kit()] {
        let mut page = page(&kit);
        let call =
            json!({ "@call": "formatString", "catalogId": BASIC, "args": { "value": "Hello" } });
        let create = json!({ "version": "1.0", "createSurface": { "surfaceId": "main", "catalogId": BASIC, "components": [
            { "id": "root", "component": "Column", "@catalogId": BASIC, "children": ["said"], "@metadata": { "extensions": { "own": 1 } } },
            { "id": "said", "component": "Text", "@catalogId": BASIC, "text": call },
        ] } });
        assert_eq!(page.check(&create), Ok(()));
        let drawn = draw_with(&kit, &mut page.clone(), &ask("Say more."), Vec::new());
        let said = drawn.said();
        let components = said.lines().nth(1).expect("the components");
        let components: Value = serde_json::from_str(components).expect("a list");
        assert_eq!(
            components,
            json!([
                { "id": "root", "component": "Column", "children": ["said"] },
                { "id": "said", "component": "Text", "text": { "@call": "formatString", "args": { "value": "Hello" } } },
            ])
        );
        // So an answer that copies what it was shown is drawn.
        let copied = json!({ "components": components });
        let drawn = draw_with(&kit, &mut page, &ask("Keep it."), vec![reply(&copied)]);
        assert_eq!(drawn.outcomes(), [Outcome::Valid], "{:?}", drawn.result);
    }
}

#[test]
fn a_table_that_somebody_else_wrote_is_known_by_its_form_and_only_by_a_kit_that_can_draw_it() {
    let table = weeks().placed();
    let by_hand = ask("Show it.").with_data(json!({ "parcels": table, "almost": { "columns": [], "rows": [] }, "level": { "value": 4, "note": "x" } }));
    let whole = json!({ "components": [{ "id": "root", "component": "Table", "title": "Parcels", "data": { "@path": "/app/parcels" } }] });
    // With Forma Data in the kit, also as its only catalog.
    let alone = ModelKit::new(&data(), DATA_TEXT).expect("Forma Data");
    for kit in [kit(), alone] {
        let drawn = draw_with(&kit, &mut page(&kit), &by_hand, vec![reply(&whole)]);
        assert!(drawn.result.is_ok(), "{:?}", drawn.result);
        let said = drawn.said();
        assert!(said.contains("\n/app/parcels: Dataset. 2 rows. \"Week of\" (date, ascending), \"Parcels\" (number)"), "{said}");
        // What only looks like one in part is data like any other.
        assert!(said.contains("{almost: {columns: any[] /* 0 items */; rows: any[] /* 0 items */}; level: {note: string; value: number}}"), "{said}");
    }
    // A kit without that catalog tells the shape, as it did before there was a table.
    for (document, text) in [(basic(), BASIC_TEXT), (workshop(), WORKSHOP_TEXT)] {
        let kit = ModelKit::new(&document, text).expect("a kit");
        let drawn = draw_with(&kit, &mut page(&kit), &by_hand, Vec::new());
        let said = drawn.said();
        assert!(said.contains("parcels: {columns: {key: string; kind: string; label: string; sorted?: string}[] /* 2 items */; rows: "), "{said}");
        assert!(!said.contains("The application placed these"), "{said}");
    }
}

#[test]
fn a_name_that_is_placed_twice_or_that_is_no_name_is_refused_before_a_model_is_asked() {
    let kit = kit();
    let table = weeks();
    let figure = this_week();
    let cases = [
        (ask("x").with_dataset("parcels", "One", &table).with_figure("parcels", "Two", &figure), "\"parcels\" is placed twice under \"/app\"."),
        (ask("x").with_data(json!({ "parcels": 1 })).with_dataset("parcels", "One", &table), "\"parcels\" is placed twice under \"/app\"."),
        (ask("x").with_dataset("a/b", "One", &table), "\"a/b\" is no name to place a table or a figure under: a name is a letter or _, then letters, digits and _."),
        (ask("x").with_figure("a~b", "One", &figure), "\"a~b\" is no name to place a table or a figure under: a name is a letter or _, then letters, digits and _."),
        (ask("x").with_figure("", "One", &figure), "\"\" is no name to place a table or a figure under: a name is a letter or _, then letters, digits and _."),
        (ask("x").with_figure("__proto__", "One", &figure), "\"__proto__\" is no name to place a table or a figure under: a name is a letter or _, then letters, digits and _."),
        (ask("x").with_figure("two words", "One", &figure), "\"two words\" is no name to place a table or a figure under: a name is a letter or _, then letters, digits and _."),
        (ask("x").with_data(json!([1, 2])).with_figure("week", "One", &figure), "A table or a figure is placed beside the data of `with_data`, and that data is no object."),
    ];
    let shown = || {
        let mut page = page(&kit);
        let drawn = draw_with(
            &kit,
            &mut page,
            &week_drawing(),
            vec![reply(&week_screen())],
        );
        assert!(drawn.result.is_ok());
        page
    };
    for (drawing, says) in cases {
        for (mut page, streamed) in [(page(&kit), false), (shown(), false), (page(&kit), true)] {
            let before = page.surface("main").map(|surface| surface.data());
            let replies = vec![reply(&week_screen())];
            let drawn = if streamed {
                stream_with(&kit, &mut page, &drawing, replies)
            } else {
                draw_with(&kit, &mut page, &drawing, replies)
            };
            let Err(DrawError::Application(problems)) = &drawn.result else {
                panic!("{says}: {:?}", drawn.result);
            };
            assert_eq!(problems[0].message, says);
            assert_eq!((drawn.asked.len(), drawn.attempts.len()), (0, 0), "{says}");
            assert_eq!(
                page.surface("main").map(|surface| surface.data()),
                before,
                "{says}"
            );
        }
    }
}

#[test]
fn the_catalogs_of_a_kit_are_what_the_validator_of_its_page_is_made_with() {
    let both = kit();
    let ids: Vec<&str> = both.catalogs().iter().map(|it| it.id()).collect();
    assert_eq!(ids, [BASIC, CATALOG_ID], "the surface's first");
    assert!(Arc::ptr_eq(both.catalog(), &both.catalogs()[0]));
    // Also for a kit of one catalog, whose components then go out without any.
    let alone = ModelKit::new(&workshop(), WORKSHOP_TEXT).expect("the workshop");
    let ids: Vec<&str> = alone.catalogs().iter().map(|it| it.id()).collect();
    assert_eq!(ids, [alone.catalog().id()]);
    let catalogs: Vec<Arc<Catalog>> = alone.catalogs().to_vec();
    let mut page = Validator::new(catalogs, ValidationConfig::outgoing());
    let note = json!({ "components": [{ "id": "root", "component": "Note", "text": "Hello" }] });
    let drawn = draw_with(&alone, &mut page, &ask("Say hello."), vec![reply(&note)]);
    assert_eq!(drawn.outcomes(), [Outcome::Valid]);
    let root = page.surface("main").and_then(|it| it.component("root"));
    assert_eq!(root.and_then(|it| it.get("@catalogId")), None);
}

/// What the lines of the README leave: the messages, the page, the table, and the model with what it was asked.
type AsInTheReadme = (Vec<Value>, Validator, Dataset, Recorded);

/// The lines of the README, "A sentence and a table". They run here as they stand there, but for the wait.
#[rustfmt::skip]
fn as_the_readme_draws(records: Vec<Value>, question: String, my_model: Recorded) -> Result<AsInTheReadme, Box<dyn std::error::Error>> {
    use forma_a2ui::{basic, data};
    // README
    let read = |document| serde_json::from_str(document).expect("the document is JSON");
    let kit = ModelKit::new(&read(basic::CATALOG), basic::INSTRUCTIONS)?.with_catalog(&read(data::CATALOG), data::INSTRUCTIONS)?;
    let mut page = Validator::new(kit.catalogs().to_vec(), ValidationConfig::outgoing());
    let columns = [Column::text("depot", "Depot"), Column::number("parcels", "Parcels")];
    let table = Dataset::from_records(columns, &records)?.sorted_by("parcels", Order::Descending)?;
    let drawing = Drawing::new("main", vec![Message::User(question)])
        .with_dataset("depots", "Parcels delivered by each depot in week 50", &table);
    let mut attempts = Vec::new();
    let messages = now(kit.draw(&my_model, &mut page, &drawing, &mut attempts))?;
    // README
    Ok((messages, page, table, my_model))
}

#[test]
fn the_example_of_the_readme_draws_a_sentence_and_a_table_of_two_catalogs() {
    let readme = include_str!("../README.md");
    let section = readme
        .split("### A sentence and a table: two catalogs on one screen")
        .nth(1);
    let section = section
        .and_then(|it| it.split("\n### ").next())
        .expect("the section");
    let block = |kind: &str| {
        let blocks = section.split(&format!("```{kind}\n")).nth(1);
        blocks
            .and_then(|it| it.split("```").next())
            .expect("a block")
            .trim()
    };
    // The answer of the README is the answer of the model here, and the line of the README is what it was told.
    let answer: Value = serde_json::from_str(block("json")).expect("the answer of the README");
    let model = Recorded::new([reply(&answer)]);
    let records = vec![
        json!({ "depot": "Harbour", "parcels": 9870 }),
        json!({ "depot": "Northgate", "parcels": 12840 }),
        json!({ "depot": "Hillcrest", "parcels": 5690 }),
    ];
    let question = "How did the depots do?".to_owned();
    let drawn = as_the_readme_draws(records, question, model);
    let (messages, mut page, table, model) = drawn.expect("a screen");
    let Some(Message::User(said)) = model.asked()[0].messages.last().cloned() else {
        panic!("what the kit says");
    };
    assert_eq!(said.lines().last(), Some(block("text")));

    let create = &messages[0]["createSurface"];
    assert_eq!(messages.len(), 1);
    assert_eq!(create["dataModel"]["app"]["depots"], table.placed());
    assert_eq!(
        create["dataModel"]["app"]["depots"]["rows"][0]["name"],
        "Northgate"
    );
    let catalog = r#""@catalogId": "https://getforma.dev/a2ui/catalogs/data/v1/catalog.json""#;
    assert!(
        section.contains(catalog),
        "the README says what the kit writes"
    );
    assert_eq!(create["components"][3]["@catalogId"], CATALOG_ID);
    assert_eq!(create["components"][2].get("@catalogId"), None);
    assert_eq!(page.complete("main"), Ok(()));

    // Each line that ran stands in the README, and the one that waits for the model stands there with its wait.
    let source = include_str!("agent_catalogs.rs");
    let ran = source.split("    // README\n").nth(1).expect("the lines");
    for line in ran.lines() {
        let line = line.trim().replace(
            "now(kit.draw(&my_model, &mut page, &drawing, &mut attempts))?",
            "kit.draw(&my_model, &mut page, &drawing, &mut attempts).await?",
        );
        assert!(section.contains(&line), "the README has no line {line:?}");
    }
    assert_eq!(ran.lines().count(), 9);
}
