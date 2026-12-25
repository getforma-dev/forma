//! The requests, and what an application has ready before it asks a model for one of them: the kit of the
//! catalog, the page with the screen that is up, and the drawing.

use std::path::{Path, PathBuf};
use std::sync::Arc;

use forma_a2ui::agent::{Asked, Drawing, Message, ModelKit, ToolDefinition};
use forma_a2ui::{Catalog, ValidationConfig, Validator};
use serde_json::Value;

const BASIC: &str = include_str!("../../../packages/a2ui/src/generated/basic-instructions.md");
const WORKSHOP: &str =
    include_str!("../../../packages/a2ui/tests/fixtures/workshop/generated/instructions.md");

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
    /// `basic` or `workshop`.
    pub catalog: String,
    /// Held back: no answer to it was looked at before the instructions were final.
    pub held: bool,
    pub surface: String,
    pub ask: String,
    /// The messages that drew the screen which is up.
    pub shown: Vec<Value>,
    /// What the application places itself, with `Drawing::with_data`.
    pub data: Option<Value>,
    /// What a person has to find on the screen afterwards.
    pub owed: Vec<Value>,
}

/// A catalog as an application has it: the document, and the kit for whole answers and for streamed ones.
pub struct Kit {
    pub document: Value,
    pub whole: ModelKit,
    pub streaming: ModelKit,
}

impl Kit {
    fn new(document: Value, instructions: &'static str) -> Self {
        let whole = ModelKit::new(&document, instructions).expect("a catalog and its instructions");
        Self {
            streaming: whole.clone().streaming(),
            whole,
            document,
        }
    }

    pub fn catalog(&self) -> &Arc<Catalog> {
        self.whole.catalog()
    }
}

pub struct Corpus {
    pub requests: Vec<Request>,
    pub basic: Kit,
    pub workshop: Kit,
}

impl Corpus {
    pub fn load() -> Self {
        let text = |value: &Value| value.as_str().expect("a text").to_owned();
        let list = |value: &Value| value.as_array().cloned().unwrap_or_default();
        let requests = json_of("evals/agent-ui/requests.json");
        let requests = requests.as_array().expect("a list").iter();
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
                    owed: list(&request["owed"]),
                })
                .collect(),
            basic: Kit::new(
                json_of("spec/vendor/a2ui/upstream/catalogs/basic/v1/catalog.json"),
                BASIC,
            ),
            workshop: Kit::new(
                json_of("packages/a2ui/tests/fixtures/workshop/generated/catalog.json"),
                WORKSHOP,
            ),
        }
    }

    pub fn request(&self, id: &str) -> &Request {
        let found = self.requests.iter().find(|request| request.id == id);
        found.unwrap_or_else(|| panic!("there is no request {id}"))
    }

    pub fn kit(&self, request: &Request) -> &Kit {
        match request.catalog.as_str() {
            "basic" => &self.basic,
            "workshop" => &self.workshop,
            other => panic!("{}: the catalog {other}", request.id),
        }
    }

    /// The page before the request, with the screen that is up.
    pub fn page(&self, request: &Request) -> Validator {
        let catalog = self.kit(request).catalog().clone();
        let mut page = Validator::new(vec![catalog], ValidationConfig::outgoing());
        for message in &request.shown {
            let taken = page.check(message);
            assert_eq!(taken, Ok(()), "{}: the screen before it", request.id);
        }
        page
    }

    /// What the application asks for: the person's words, the surface, and its own data.
    pub fn drawing(&self, request: &Request) -> Drawing {
        let drawing = Drawing::new(&request.surface, vec![Message::User(request.ask.clone())]);
        match &request.data {
            Some(data) => drawing.with_data(data.clone()),
            None => drawing,
        }
    }
}

/// A short name for everything that a model is told in one call: the system text, the tool, and the
/// conversation. FNV-1a, 64 bits: it shows a change, and is no protection against anybody.
pub fn told(asked: &Asked, tool: &ToolDefinition) -> String {
    let mut hash: u64 = 0xcbf2_9ce4_8422_2325;
    let mut add = |text: &str| {
        for byte in text.bytes().chain([0]) {
            hash = (hash ^ u64::from(byte)).wrapping_mul(0x0000_0100_0000_01b3);
        }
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
    format!("{hash:016x}")
}
