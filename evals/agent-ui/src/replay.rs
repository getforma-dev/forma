//! A recorded run through the kit again, with no model: what the loop makes of the answers, what goes to
//! the page, and what a person then finds there.

use std::collections::VecDeque;
use std::future::Future;
use std::pin::pin;
use std::sync::Mutex;
use std::task::{Context, Poll, Waker};

use forma_a2ui::agent::{
    Asked, Attempt, ModelKit, ModelRequest, Outcome, Piece, Provider, Recorded, Reply, ReplyParts,
    StreamingProvider, ToolCall, Usage,
};
use forma_a2ui::Validator;
use serde_json::{json, Value};

use super::corpus::{name_of, told, Corpus, Request};
use super::owed::missing;
use super::screen::{Screen, Stage};

/// Nothing in a replay waits, so a future is ready when it is first asked.
pub fn now<F: Future>(future: F) -> F::Output {
    match pin!(future).poll(&mut Context::from_waker(Waker::noop())) {
        Poll::Ready(output) => output,
        Poll::Pending => panic!("nothing here waits"),
    }
}

/// What became of an answer, as a recording writes it: `valid`, `unreadable`, `no answer`, or `refused` with
/// its codes.
pub fn word(outcome: &Outcome) -> String {
    match outcome {
        Outcome::Valid => "valid".to_owned(),
        Outcome::Unreadable => "unreadable".to_owned(),
        Outcome::NoAnswer => "no answer".to_owned(),
        Outcome::Refused(codes) => {
            let codes: Vec<String> = codes
                .iter()
                .map(|code| json!(code).as_str().unwrap_or_default().to_owned())
                .collect();
            format!("refused {}", codes.join(" "))
        }
        _ => "unfinished".to_owned(),
    }
}

/// The answers of a recorded run, as a provider gives them.
pub fn replies(run: &Value) -> Vec<Reply> {
    let calls = run["calls"].as_array().expect("calls").iter();
    calls
        .map(|call| Reply {
            calls: call["tool"]
                .as_array()
                .into_iter()
                .flatten()
                .map(|tool| ToolCall {
                    name: tool[0].as_str().expect("a name").to_owned(),
                    arguments: tool[1].as_str().expect("arguments").to_owned(),
                })
                .collect(),
            cut_off: call["cutOff"] == true,
            usage: Usage::new(call["tokensIn"].as_u64(), call["tokensOut"].as_u64()),
        })
        .collect()
}

/// One recorded run, played again.
pub struct Ran<'a> {
    pub name: String,
    pub request: &'a Request,
    pub model: String,
    /// `draw` or `stream`: how the model was asked when it was recorded.
    pub how: String,
    /// The outcome of each call when it was recorded.
    pub recorded: Vec<String>,
    /// The outcome of each call now.
    pub attempts: Vec<Attempt>,
    /// What goes to the page. Empty when no answer was valid.
    pub sent: Vec<Value>,
    pub before: Validator,
    pub after: Validator,
    /// What the request is owed and the screen lacks. `Err` when there is no screen to read.
    pub missing: Result<Vec<String>, String>,
    /// Every call's tokens in, tokens out and seconds, as the provider counted them.
    pub cost: Vec<(u64, u64, f64)>,
}

impl Ran<'_> {
    pub fn valid_at_once(&self) -> bool {
        self.attempts
            .first()
            .is_some_and(|first| first.outcome == Outcome::Valid)
    }

    pub fn valid(&self) -> bool {
        self.attempts
            .last()
            .is_some_and(|last| last.outcome == Outcome::Valid)
    }

    /// How long a person waited for the screen: the seconds of every call, repairs included. `None` when no
    /// answer was valid, so there was no screen to wait for.
    pub fn seconds_to_a_screen(&self) -> Option<f64> {
        self.valid()
            .then(|| self.cost.iter().map(|call| call.2).sum())
    }

    /// Whether a person finds everything that the request is owed.
    pub fn serves(&self) -> bool {
        self.missing.as_ref().is_ok_and(Vec::is_empty)
    }
}

pub fn replay<'a>(corpus: &'a Corpus, stage: &Stage, run: &Value) -> Ran<'a> {
    let text = |name: &str| {
        run[name]
            .as_str()
            .unwrap_or_else(|| panic!("a run without {name}"))
            .to_owned()
    };
    let request = corpus.request(&text("request"));
    let how = text("how");
    let kit = corpus.kit(request);
    let kit = if how == "stream" {
        &kit.streaming
    } else {
        &kit.whole
    };
    let before = corpus.page(request);
    let model = Recorded::new(replies(run));
    let (mut after, mut attempts) = (before.clone(), Vec::new());
    let drawn = now(kit.draw(&model, &mut after, &corpus.drawing(request), &mut attempts));
    let sent = drawn.unwrap_or_default();
    let screen = if sent.is_empty() {
        Err("no answer was valid".to_owned())
    } else {
        Screen::read(&after, &request.surface, stage)
    };
    let missing = screen.map(|screen| missing(&request.owed, &screen));
    let count = |call: &Value, name: &str| call[name].as_u64().unwrap_or_default();
    let calls = run["calls"].as_array().expect("calls").iter();
    Ran {
        name: text("run"),
        model: text("model"),
        recorded: run["outcomes"]
            .as_array()
            .into_iter()
            .flatten()
            .filter_map(Value::as_str)
            .map(str::to_owned)
            .collect(),
        cost: calls
            .map(|call| {
                (
                    count(call, "tokensIn"),
                    count(call, "tokensOut"),
                    call["seconds"].as_f64().unwrap_or_default(),
                )
            })
            .collect(),
        request,
        how,
        attempts,
        sent,
        before,
        after,
        missing,
    }
}

/// The model of a recorded run and how long a person waited for its screen, by what the recording itself says:
/// the seconds of every call when the last one was valid. For runs of a kit that is gone, which cannot be
/// played again.
pub fn waited(run: &Value) -> (String, Option<f64>) {
    let model = run["model"].as_str().expect("a model").to_owned();
    let outcomes = run["outcomes"].as_array().expect("outcomes");
    let calls = run["calls"].as_array().expect("calls").iter();
    let seconds: f64 = calls.filter_map(|call| call["seconds"].as_f64()).sum();
    let valid = outcomes.last().is_some_and(|last| last == "valid");
    (model, valid.then_some(seconds))
}

/// The lines of a recording.
pub fn runs_of(text: &str) -> Vec<Value> {
    let lines = text.lines().filter(|line| !line.trim().is_empty());
    lines
        .map(|line| serde_json::from_str(line).expect("a line of JSON"))
        .collect()
}

/// One name for what the models are told in the first call of each request, both ways to ask. A recording was
/// made with one such text, and answers nothing about another.
pub fn told_in_all(corpus: &Corpus) -> String {
    let mut all = String::new();
    for request in &corpus.requests {
        let kit = corpus.kit(request);
        for kit in [&kit.whole, &kit.streaming] {
            let model = Recorded::new([]);
            let mut page = corpus.page(request);
            let asked = now(kit.draw(&model, &mut page, &corpus.drawing(request), &mut Vec::new()));
            assert!(asked.is_err(), "nothing is recorded, so nothing is drawn");
            all.push_str(&told(&model.asked()[0]));
        }
    }
    name_of(&all)
}

/// The name of all that the models are told in the repairs of a recording, from the answers that they repair. The order
/// of the runs is not in it.
pub fn repairs_in_all(corpus: &Corpus, runs: &[Value]) -> String {
    let mut all = Vec::new();
    for run in runs {
        let repairs = asked(corpus, run).1.into_iter().skip(1);
        all.extend(repairs.map(|asked| told(&asked)));
    }
    all.sort_unstable();
    name_of(&all.concat())
}

/// What the kit asks of a model in each call of a recorded run, as it says it today.
pub fn asked<'a>(corpus: &'a Corpus, run: &Value) -> (&'a ModelKit, Vec<Asked>) {
    let request = corpus.request(run["request"].as_str().expect("a request"));
    let kit = corpus.kit(request);
    let kit = if run["how"] == "stream" {
        &kit.streaming
    } else {
        &kit.whole
    };
    let model = Recorded::new(replies(run));
    let mut page = corpus.page(request);
    // How the run ends is not the question here.
    let _ = now(kit.draw(&model, &mut page, &corpus.drawing(request), &mut Vec::new()));
    (kit, model.asked())
}

/// The one message that paints a surface as a page holds it: its root first, then its components by their ids.
pub fn paint(page: &Validator, id: &str) -> Option<Value> {
    let surface = page.surface(id)?;
    let mut ids: Vec<&str> = surface.component_ids().collect();
    ids.sort_unstable_by_key(|id| (*id != "root", *id));
    let components: Vec<_> = ids.iter().map(|id| surface.component(id)).collect();
    let body = json!({ "surfaceId": id, "catalogId": surface.catalog_id(), "components": components, "dataModel": surface.data() });
    Some(json!({ "version": "1.0", "createSurface": body }))
}

/// What a surface holds, to compare two of them.
pub fn held(page: &Validator, id: &str) -> Value {
    let Some(surface) = page.surface(id) else {
        return Value::Null;
    };
    let mut ids: Vec<&str> = surface.component_ids().collect();
    ids.sort_unstable();
    let components: Vec<_> = ids.iter().map(|id| surface.component(id)).collect();
    json!({ "catalog": surface.catalog_id(), "returns": surface.sends_data_model(), "components": components, "data": surface.data() })
}

/// A model whose first answer arrives in pieces, and whose repairs are whole.
pub struct InPieces {
    first: Mutex<VecDeque<Piece>>,
    repairs: Recorded,
}

#[derive(Debug, PartialEq)]
pub struct Lost;

pub struct Pieces(VecDeque<Piece>);

impl ReplyParts for Pieces {
    type Error = Lost;

    async fn next(&mut self) -> Result<Piece, Lost> {
        self.0.pop_front().ok_or(Lost)
    }
}

impl Provider for InPieces {
    type Error = Lost;

    async fn answer(&self, request: &ModelRequest<'_>) -> Result<Reply, Lost> {
        self.repairs.answer(request).await.map_err(|_| Lost)
    }
}

impl StreamingProvider for InPieces {
    type Parts = Pieces;

    async fn stream(&self, _: &ModelRequest<'_>) -> Result<Pieces, Lost> {
        Ok(Pieces(std::mem::take(
            &mut *self.first.lock().expect("no test panics with it"),
        )))
    }
}

/// xorshift64: the same places in every run of the test.
pub struct Random(pub u64);

impl Random {
    pub fn below(&mut self, limit: usize) -> usize {
        self.0 ^= self.0 << 13;
        self.0 ^= self.0 >> 7;
        self.0 ^= self.0 << 17;
        usize::try_from(self.0 % limit.max(1) as u64).expect("below a usize")
    }
}

/// One recorded run through `stream`, its first answer cut at `count` random places: the loop judges it as `draw`
/// does, the page takes every message, and it ends with the same surface as the whole answer. Whether the page
/// was given something before the end.
///
/// # Panics
///
/// When any of that does not hold.
pub fn in_pieces(
    corpus: &Corpus,
    run: &Value,
    whole: &Ran<'_>,
    random: &mut Random,
    count: usize,
) -> bool {
    let request = whole.request;
    let id = request.surface.as_str();
    // Few large pieces, then many small ones.

    let mut answers = VecDeque::from(replies(run));
    let first = answers.pop_front().expect("a first answer");
    let mut pieces = VecDeque::new();
    for call in &first.calls {
        pieces.push_back(Piece::Call {
            name: call.name.clone(),
        });
        let bytes = call.arguments.as_bytes();
        let mut cuts: Vec<usize> = (0..count).map(|_| random.below(bytes.len() + 1)).collect();
        cuts.push(bytes.len());
        cuts.sort_unstable();
        let mut from = 0;
        for end in cuts {
            pieces.push_back(Piece::Arguments(bytes[from..end].to_vec()));
            from = end;
        }
    }
    pieces.push_back(Piece::End {
        cut_off: first.cut_off,
        usage: first.usage,
    });
    let model = InPieces {
        first: Mutex::new(pieces),
        repairs: Recorded::new(answers),
    };
    let (mut record, mut page) = (whole.before.clone(), whole.before.clone());
    let mut attempts = Vec::new();
    let drawing = corpus.drawing(request);
    let mut given = 0;
    let result = {
        let mut stream =
            corpus
                .kit(request)
                .streaming
                .stream(&model, &mut record, &drawing, &mut attempts);
        loop {
            match now(stream.next()) {
                Ok(Some(messages)) => {
                    for message in &messages {
                        assert_eq!(
                            page.check(message),
                            Ok(()),
                            "{}: the page takes {message}",
                            whole.name
                        );
                    }
                    given += 1;
                }
                Ok(None) => break Ok(()),
                Err(error) => break Err(error),
            }
        }
    };
    let name = &whole.name;
    assert_eq!(result.is_ok(), whole.valid(), "{name} in {count} pieces");
    let outcomes = |attempts: &[forma_a2ui::agent::Attempt]| {
        attempts
            .iter()
            .map(|attempt| word(&attempt.outcome))
            .collect::<Vec<_>>()
    };
    assert_eq!(
        outcomes(&attempts),
        outcomes(&whole.attempts),
        "{name} in {count} pieces"
    );
    assert_eq!(
        held(&record, id),
        held(&whole.after, id),
        "{name} in {count} pieces: the surface"
    );
    assert_eq!(
        held(&page, id),
        held(&whole.after, id),
        "{name} in {count} pieces: what the page was sent"
    );
    given > 1
}
