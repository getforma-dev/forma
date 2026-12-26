//! The requests, and what an application has ready before it asks a model for one of them: the kit of the
//! catalog, the page with the screen that is up, and the drawing.

use std::path::{Path, PathBuf};
use std::sync::Arc;

use forma_a2ui::agent::{Asked, Drawing, Message, ModelKit};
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
