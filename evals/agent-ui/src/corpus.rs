//! The requests, and what an application has ready before it asks a model for one of them: the kit of the
//! catalog, the page with the screen that is up, and the drawing.

use std::path::{Path, PathBuf};
use std::sync::Arc;

use forma_a2ui::agent::{Asked, Drawing, Message, ModelKit, Recorded, Reply, ToolCall};
use forma_a2ui::dataset::{Column, Dataset, Figure, Good, Order};
use forma_a2ui::{Catalog, ValidationConfig, Validator};
use serde_json::{json, Value};

use super::replay::now;

const BASIC: &str = include_str!("../../../packages/a2ui/src/generated/basic-instructions.md");
const WORKSHOP: &str =
    include_str!("../../../packages/a2ui/tests/fixtures/workshop/generated/instructions.md");
const DATA: &str = include_str!("../../../packages/a2ui-data/src/generated/instructions.md");

/// The requests with two catalogs in one screen: the Basic Catalog, and Forma Data beside it.
pub const DATA_REQUESTS: &str = "evals/agent-ui/requests-data.json";

/// The root of the repository.
pub fn root() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR")).join("../..")
}

pub fn read(path: &str) -> String {
    let path = root().join(path);
    std::fs::read_to_string(&path).unwrap_or_else(|error| panic!("{}: {error}", path.display()))
}

pub fn json_of(path: &str) -> Value {
    serde_json::from_str(&read(path)).unwrap_or_else(|error| panic!("{path}: {error}"))
}

/// One request of `requests.json`.
pub struct Request {
    pub id: String,
    /// `study`, `basic` or `application`.
    pub kind: String,
    /// `basic`, `workshop`, or `basic+data` for the Basic Catalog with Forma Data beside it.
    pub catalog: String,
    /// Held back: no answer to it was looked at before the instructions were final.
    pub held: bool,
    pub surface: String,
    pub ask: String,
    /// The messages that drew the screen which is up.
    pub shown: Vec<Value>,
    /// What the application places itself, with `Drawing::with_data`.
    pub data: Option<Value>,
    /// The tables that it places with `Drawing::with_dataset`, each by its name under `/app`.
    pub tables: Vec<(String, String, Dataset)>,
    /// The figures that it places with `Drawing::with_figure`.
    pub figures: Vec<(String, String, Figure)>,
    /// An answer that the kit drew before, with the same tables and figures: the screen that is up.
    pub up: Option<Value>,
    /// Whether the application places its tables and figures again when the screen is changed.
    pub again: bool,
    /// What a person has to find on the screen afterwards.
    pub owed: Vec<Value>,
}

/// A catalog as an application has it: the kit for whole answers, and the one for streamed ones.
pub struct Kit {
    pub whole: ModelKit,
    pub streaming: ModelKit,
}

impl Kit {
    fn new(document: &Value, instructions: &'static str) -> Self {
        let whole = ModelKit::new(document, instructions).expect("a catalog and its instructions");
        Self {
            streaming: whole.clone().streaming(),
            whole,
        }
    }

    pub fn catalog(&self) -> &Arc<Catalog> {
        self.whole.catalog()
    }
}

/// What a request places by name, each with its sentence.
fn placed<T>(named: &Value, read: fn(&Value) -> T) -> Vec<(String, String, T)> {
    let named = named.as_object().into_iter().flatten();
    let one = |(name, placed): (&String, &Value)| {
        let sentence = placed["sentence"].as_str().expect("a sentence").to_owned();
        (name.clone(), sentence, read(placed))
    };
    named.map(one).collect()
}

/// A table as a request describes it: `columns`, and `records` or `make` for so many made-up ones, then `share`,
/// `sorted`, `first` and `total` as the builder has them.
fn table_of(table: &Value) -> Dataset {
    let text = |value: &Value| value.as_str().expect("a text").to_owned();
    let columns: Vec<&Value> = table["columns"]
        .as_array()
        .expect("columns")
        .iter()
        .collect();
    let column = |column: &&Value| {
        let (key, label) = (text(&column["key"]), text(&column["label"]));
        let made = match column["kind"].as_str() {
            Some("number") => Column::number(key, label),
            Some("date") => Column::date(key, label),
            _ => Column::text(key, label),
        };
        match column["unit"].as_str() {
            Some(unit) => made.unit(unit),
            None => made,
        }
    };
    // Records that nobody typed: a name, a number and a day that follow from the place of the row.
    let made = |at: u64| {
        let member = |column: &&Value| {
            let value = match column["kind"].as_str() {
                Some("number") => json!((at * 7919 + 13) % 997),
                Some("date") => json!(format!("2026-11-{:02}", 30 - at % 30)),
                _ => json!(format!("{}-{}", text(&column["made"]), 4000 + at)),
            };
            (text(&column["key"]), value)
        };
        Value::Object(columns.iter().map(member).collect())
    };
    let records: Vec<Value> = match table["make"].as_u64() {
        Some(count) => (0..count).map(made).collect(),
        None => table["records"].as_array().expect("records").clone(),
    };
    let mut dataset = Dataset::from_records(columns.iter().map(column), &records).expect("a table");
    if let Some(share) = table.get("share") {
        let (of, label) = (text(&share[0]), text(&share[1]));
        dataset = dataset.share_of(&of, label).expect("a share");
    }
    if let Some(sorted) = table.get("sorted") {
        let order = if sorted[1] == "descending" {
            Order::Descending
        } else {
            Order::Ascending
        };
        dataset = dataset
            .sorted_by(&text(&sorted[0]), order)
            .expect("an order");
    }
    let number = |name: &str| table[name].as_u64().and_then(|it| usize::try_from(it).ok());
    if let Some(first) = number("first") {
        dataset = dataset.first(first).expect("so many rows");
    }
    if let Some(total) = number("total") {
        dataset = dataset.total(total).expect("a total");
    }
    dataset
}

/// A figure as a request describes it, with the members of `Figure`.
fn figure_of(figure: &Value) -> Figure {
    let number = |name: &str| figure[name].as_f64();
    let mut made = Figure::new(number("value").expect("a value")).expect("a figure");
    if let Some(previous) = number("previous") {
        made = made.previous(previous).expect("a number before");
    }
    let text = |name: &str| figure[name].as_str().map(str::to_owned);
    if let Some(unit) = text("unit") {
        made = made.unit(unit);
    }
    if let Some(period) = text("period") {
        made = made.period(period);
    }
    if let Some(own) = text("text") {
        made = made.text(own);
    }
    match figure["good"].as_str() {
        Some("up") => made.good(Good::Up),
        Some("down") => made.good(Good::Down),
        _ => made,
    }
}

pub struct Corpus {
    pub requests: Vec<Request>,
    /// Each catalog by the name that the requests call it.
    kits: Vec<(String, Kit)>,
}

impl Corpus {
    /// The requests of this folder, with the Basic Catalog and the catalog of the workshop.
    pub fn load() -> Self {
        Self::with(&root().join("evals/agent-ui/requests.json"), Vec::new())
    }

    /// Other requests, and more catalogs for them: each a name, its document, and the text of its
    /// generated `instructions.md`.
    pub fn with(requests: &Path, more: Vec<(String, Value, &'static str)>) -> Self {
        let text = |value: &Value| value.as_str().expect("a text").to_owned();
        let list = |value: &Value| value.as_array().cloned().unwrap_or_default();
        let file = std::fs::read_to_string(requests)
            .unwrap_or_else(|error| panic!("{}: {error}", requests.display()));
        let requests: Value = serde_json::from_str(&file)
            .unwrap_or_else(|error| panic!("{}: {error}", requests.display()));
        let requests = requests.as_array().expect("a list").iter();
        let mut kits = vec![
            (
                "basic".to_owned(),
                Kit::new(
                    &json_of("spec/vendor/a2ui/upstream/catalogs/basic/v1/catalog.json"),
                    BASIC,
                ),
            ),
            (
                "workshop".to_owned(),
                Kit::new(
                    &json_of("packages/a2ui/tests/fixtures/workshop/generated/catalog.json"),
                    WORKSHOP,
                ),
            ),
        ];
        let both = ModelKit::new(
            &json_of("spec/vendor/a2ui/upstream/catalogs/basic/v1/catalog.json"),
            BASIC,
        );
        let data = json_of("packages/a2ui-data/src/generated/catalog.json");
        let both = both.and_then(|kit| kit.with_catalog(&data, DATA));
        let whole = both.expect("the Basic Catalog and Forma Data");
        let streaming = whole.clone().streaming();
        kits.push(("basic+data".to_owned(), Kit { whole, streaming }));
        kits.extend(
            more.into_iter()
                .map(|(name, document, instructions)| (name, Kit::new(&document, instructions))),
        );
        Self {
            requests: requests
                .map(|request| Request {
                    id: text(&request["id"]),
                    kind: text(&request["kind"]),
                    catalog: text(&request["catalog"]),
                    held: request["held"] == true,
                    surface: text(&request["surface"]),
                    ask: text(&request["ask"]),
                    shown: list(&request["shown"]),
                    data: request.get("data").cloned(),
                    tables: placed(&request["tables"], table_of),
                    figures: placed(&request["figures"], figure_of),
                    up: request.get("up").cloned(),
                    again: request["again"] != false,
                    owed: list(&request["owed"]),
                })
                .collect(),
            kits,
        }
    }

    /// The same, with every setting of every component in the schema of the tool.
    pub fn whole_schema(mut self) -> Self {
        for (_, kit) in &mut self.kits {
            kit.whole = kit.whole.clone().whole_schema();
            kit.streaming = kit.streaming.clone().whole_schema();
        }
        self
    }

    pub fn kit_named(&self, name: &str) -> &Kit {
        let found = self.kits.iter().find(|(known, _)| known == name);
        &found
            .unwrap_or_else(|| panic!("there is no catalog {name}"))
            .1
    }

    pub fn request(&self, id: &str) -> &Request {
        let found = self.requests.iter().find(|request| request.id == id);
        found.unwrap_or_else(|| panic!("there is no request {id}"))
    }

    pub fn kit(&self, request: &Request) -> &Kit {
        self.kit_named(&request.catalog)
    }

    /// The page before the request, with the screen that is up.
    pub fn page(&self, request: &Request) -> Validator {
        let kit = &self.kit(request).whole;
        let mut page = Validator::new(kit.catalogs().to_vec(), ValidationConfig::outgoing());
        for message in &request.shown {
            let taken = page.check(message);
            assert_eq!(taken, Ok(()), "{}: the screen before it", request.id);
        }
        if let Some(up) = &request.up {
            // The kit drew it, with what the application placed then.
            let call = ToolCall {
                name: "draw_surface".to_owned(),
                arguments: up.to_string(),
            };
            let model = Recorded::new([Reply {
                calls: vec![call],
                ..Reply::default()
            }]);
            let drawing = self.placing(request, Drawing::new(&request.surface, Vec::new()));
            let drawn = now(kit.draw(&model, &mut page, &drawing, &mut Vec::new()));
            assert!(drawn.is_ok(), "{}: the screen before it", request.id);
        }
        page
    }

    /// What the application asks for: the person's words, the surface, and its own data.
    pub fn drawing(&self, request: &Request) -> Drawing {
        let drawing = Drawing::new(&request.surface, vec![Message::User(request.ask.clone())]);
        if request.again {
            self.placing(request, drawing)
        } else {
            drawing
        }
    }

    /// A drawing with all that the application places for a request.
    fn placing(&self, request: &Request, drawing: Drawing) -> Drawing {
        let mut drawing = match &request.data {
            Some(data) => drawing.with_data(data.clone()),
            None => drawing,
        };
        for (name, sentence, table) in &request.tables {
            drawing = drawing.with_dataset(name, sentence, table);
        }
        for (name, sentence, figure) in &request.figures {
            drawing = drawing.with_figure(name, sentence, figure);
        }
        drawing
    }
}

/// A short name for a text. FNV-1a, 64 bits: it shows a change, and is no protection against anybody.
pub fn name_of(text: &str) -> String {
    let mut hash: u64 = 0xcbf2_9ce4_8422_2325;
    for byte in text.bytes() {
        hash = (hash ^ u64::from(byte)).wrapping_mul(0x0000_0100_0000_01b3);
    }
    format!("{hash:016x}")
}

/// The name of everything that a model is told in one call: the system text, the tool, and the conversation.
pub fn told(asked: &Asked) -> String {
    let tool = &asked.tool;
    let mut all = String::new();
    let mut add = |text: &str| {
        all.push_str(text);
        all.push('\0');
    };
    add(&asked.system);
    add(tool.name);
    add(tool.description);
    add(&tool.parameters.to_string());
    for message in &asked.messages {
        match message {
            Message::User(text) | Message::Assistant(text) => add(text),
            _ => add("a tool"),
        }
    }
    name_of(&all)
}
