//! Asks models for the screens of `evals/agent-ui/requests.json` and records every answer. Not for CI: the
//! test `agent_evals` of the crate plays the recording again there, with no model.
//!
//! ```text
//! cargo run -p forma-a2ui --features agent,ssr --example record_surfaces -- record --out <file.jsonl> [--open | --held]
//!     [--only b01,w03] [--plan claude-haiku-5-5:2+1,claude-sonnet-5-6:2+1,claude-opus-5-6:1+0] [--calls 300] [--ledger <file>]
//!     [--at-once 2] [--whole-schema]
//! cargo run -p forma-a2ui --features agent,ssr --example record_surfaces -- report <file.jsonl>... [--each]
//! cargo run -p forma-a2ui --features agent,ssr --example record_surfaces -- told <file.jsonl>...
//! ```
//!
//! `print <id>` shows what a model is told for a request, `said <file.jsonl> <run>` what it was told in each
//! call of a recorded run, `screen <file.jsonl> <run>` what a person finds after it, and `paint <file.jsonl> <run>`
//! the message that paints its surface, for a test that draws it.
//!
//! The model is the installed Claude Code command line in print mode: a new process for each call, in an
//! empty folder, with no tools of its own and no settings, at most four at once. It is signed in already,
//! so no key is read, kept or printed here. The kit's system text goes in as the system prompt, the
//! conversation as the prompt, and the schema of `draw_surface` as the schema of the answer, which the
//! command line offers to the model as a tool under its own name. The first call of that tool is the answer:
//! what the command line would do about a wrong one is never waited for.
//!
//! `--plan` names each model with how many runs of a request go through `ModelKit::draw` and how many
//! through `ModelKit::stream`. A run that is in the file already is not made again. `--at-once` is how many
//! calls run side by side, four at most and by default. Two recordings that are compared for their seconds run
//! side by side, each with two and the same `--only` and `--plan`, so that a run and its counterpart meet the same
//! minutes. `began` in each line, in seconds since 1970, shows whether they did.
//! `--whole-schema` offers the tool with every setting of every component in its schema, as
//! `ModelKit::whole_schema` does. `report`, `print`, `said` and `screen` take it too, for a recording that was made so.
//!
//! Every command takes other requests with `--requests <file.json>`, and `record` and `report` a catalog for them
//! with `--catalog <name>=<catalog.json>,<instructions.md>`. Without compiled views of that catalog a report
//! counts what is valid, and not what a person finds. The requests with two catalogs in one screen are
//! `--requests evals/agent-ui/requests-data.json`: their catalog is `basic+data`, the Basic Catalog with Forma
//! Data beside it, and a request may place tables and figures with `tables` and `figures`.

#![allow(clippy::print_stdout, clippy::print_stderr)] // it reports to whoever runs it

#[allow(unreachable_pub, dead_code)]
mod corpus;
#[allow(unreachable_pub, dead_code)]
mod format;
#[allow(unreachable_pub, dead_code)]
mod open;
#[allow(unreachable_pub, dead_code)]
mod owed;
#[allow(unreachable_pub, dead_code)]
mod replay;
#[allow(unreachable_pub, dead_code)]
mod report;
#[allow(unreachable_pub, dead_code)]
mod screen;

use std::collections::{HashSet, VecDeque};
use std::fmt;
use std::fs::OpenOptions;
use std::io::{BufRead, BufReader, Lines, Write};
use std::path::PathBuf;
use std::process::{Child, ChildStdout, Command, Stdio};
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::mpsc::{channel, RecvTimeoutError, Sender};
use std::sync::{Arc, Mutex, PoisonError};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use forma_a2ui::agent::{
    DrawError, Message, ModelRequest, Part, Piece, Provider, Reply, ReplyParts, StreamingProvider,
    ToolCall, Usage,
};
use serde_json::{json, Value};

use corpus::{Corpus, Request};
use replay::{asked, now, repairs_in_all, runs_of, told_in_all, word};

/// The name under which the command line offers the schema of an answer as a tool.
const OFFERED_AS: &str = "StructuredOutput";
const TOOL: &str = "draw_surface";
/// How long one call may take.
const PATIENCE: Duration = Duration::from_secs(300);
const PLAN: &str = "claude-haiku-5-5:2+1,claude-sonnet-5-6:2+1,claude-opus-5-6:1+0";

/// Why a call gave no answer.
#[derive(Debug)]
enum Lost {
    /// The account's limit, or the limit on calls that was given. Nothing more is asked.
    Limit(String),
    Failed(String),
}

impl fmt::Display for Lost {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        let (Self::Limit(why) | Self::Failed(why)) = self;
        formatter.write_str(why)
    }
}

/// What every call shares: the limit on calls, and where the system prompts are written.
struct Desk {
    folder: PathBuf,
    calls: AtomicUsize,
    limit: usize,
    stopped: Mutex<Option<String>>,
    /// A file that gets a line for each call, so that the calls of several recordings can be counted.
    ledger: Option<PathBuf>,
}

/// The command line as a provider, for one run. It keeps what each call answered.
struct CommandLine<'a> {
    desk: &'a Desk,
    model: String,
    answers: Arc<Mutex<Vec<Value>>>,
}

/// An answer while it arrives.
struct Answer {
    child: Child,
    lines: Lines<BufReader<ChildStdout>>,
    started: Instant,
    input: Option<u64>,
    tool: Vec<(String, String)>,
    answers: Arc<Mutex<Vec<Value>>>,
    /// Dropped with the answer, which tells the watch that it is over.
    _over: Sender<()>,
}

impl Drop for Answer {
    fn drop(&mut self) {
        // The command line may go on after the first answer. Nobody waits for that.
        let _ = self.child.kill();
        let _ = self.child.wait();
    }
}

impl CommandLine<'_> {
    fn ask(&self, request: &ModelRequest<'_>) -> Result<Answer, Lost> {
        let desk = self.desk;
        let stopped = || {
            desk.stopped
                .lock()
                .unwrap_or_else(PoisonError::into_inner)
                .clone()
        };
        if let Some(why) = stopped() {
            return Err(Lost::Limit(why));
        }
        let call = desk.calls.fetch_add(1, Ordering::SeqCst);
        if call >= desk.limit {
            return Err(Lost::Limit(format!("the limit of {} calls", desk.limit)));
        }
        if let Some(ledger) = &desk.ledger {
            let line = format!("{} {}\n", self.model, request.messages.len());
            let file = OpenOptions::new().create(true).append(true).open(ledger);
            let _ = file.and_then(|mut file| file.write_all(line.as_bytes()));
        }
        let system = desk.folder.join(format!("system-{call}.md"));
        let failed = |error: std::io::Error| Lost::Failed(error.to_string());
        std::fs::write(&system, request.system).map_err(failed)?;
        // A conversation of one role is one prompt.
        let said = request.messages.iter().map(|message| match message {
            Message::User(text) | Message::Assistant(text) => text.as_str(),
            _ => panic!("no request here has a tool call in its conversation"),
        });
        let prompt = said.collect::<Vec<_>>().join("\n\n");
        let mut command = Command::new("claude");
        command.args(["--print", "--model", &self.model, "--system-prompt-file"]);
        command.arg(&system);
        command.args([
            "--tools",
            "",
            "--setting-sources",
            "",
            "--strict-mcp-config",
        ]);
        command.args(["--disable-slash-commands", "--no-session-persistence"]);
        command.args([
            "--output-format",
            "stream-json",
            "--verbose",
            "--include-partial-messages",
        ]);
        command.args(["--json-schema", &request.tool.parameters.to_string()]);
        // Only what the command line needs to start and to find its own sign-in.
        command.env_clear();
        for name in ["HOME", "PATH", "USER", "TMPDIR", "LANG", "SHELL"] {
            if let Some(value) = std::env::var_os(name) {
                command.env(name, value);
            }
        }
        command.current_dir(desk.folder.join("empty"));
        command
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::null());
        let mut child = command.spawn().map_err(failed)?;
        let mut stdin = child.stdin.take().expect("its input");
        stdin.write_all(prompt.as_bytes()).map_err(failed)?;
        drop(stdin);
        let lines = BufReader::new(child.stdout.take().expect("its output")).lines();
        let (over, watch) = channel::<()>();
        let id = child.id().to_string();
        std::thread::spawn(move || {
            if watch.recv_timeout(PATIENCE) == Err(RecvTimeoutError::Timeout) {
                let _ = Command::new("kill").arg(&id).status();
            }
        });
        Ok(Answer {
            child,
            lines,
            started: Instant::now(),
            input: None,
            tool: Vec::new(),
            answers: Arc::clone(&self.answers),
            _over: over,
        })
    }
}

impl ReplyParts for Answer {
    type Error = Lost;

    async fn next(&mut self) -> Result<Piece, Lost> {
        loop {
            let line = match self.lines.next() {
                Some(Ok(line)) => line,
                _ => {
                    return Err(Lost::Failed(
                        "the command line ended without an answer".to_owned(),
                    ))
                }
            };
            let Ok(line) = serde_json::from_str::<Value>(&line) else {
                continue;
            };
            if line["type"] == "result" {
                let why = line["result"]
                    .as_str()
                    .unwrap_or("no answer")
                    .chars()
                    .take(200)
                    .collect::<String>();
                return Err(if why.to_lowercase().contains("limit") {
                    Lost::Limit(why)
                } else {
                    Lost::Failed(why)
                });
            }
            let event = &line["event"];
            let tokens = |usage: &Value, names: &[&str]| -> Option<u64> {
                let counts = names.iter().filter_map(|name| usage[*name].as_u64());
                usage.is_object().then(|| counts.sum())
            };
            match event["type"].as_str() {
                Some("message_start") => {
                    let all = [
                        "input_tokens",
                        "cache_creation_input_tokens",
                        "cache_read_input_tokens",
                    ];
                    self.input = tokens(&event["message"]["usage"], &all);
                    return Ok(Piece::Usage(Usage::new(self.input, None)));
                }
                Some("content_block_start") if event["content_block"]["type"] == "tool_use" => {
                    let name = event["content_block"]["name"].as_str().unwrap_or_default();
                    let name = if name == OFFERED_AS { TOOL } else { name };
                    self.tool.push((name.to_owned(), String::new()));
                    return Ok(Piece::Call {
                        name: name.to_owned(),
                    });
                }
                Some("content_block_delta") if event["delta"]["type"] == "input_json_delta" => {
                    let text = event["delta"]["partial_json"].as_str().unwrap_or_default();
                    if let Some((_, arguments)) = self.tool.last_mut().filter(|_| !text.is_empty())
                    {
                        arguments.push_str(text);
                        return Ok(Piece::Arguments(text.into()));
                    }
                }
                Some("message_delta") => {
                    let output = tokens(&event["usage"], &["output_tokens"]);
                    let thinking =
                        event["usage"]["output_tokens_details"]["thinking_tokens"].as_u64();
                    let cut_off = event["delta"]["stop_reason"] == "max_tokens";
                    let mut usage = Usage::new(self.input, output);
                    if let Some(thinking) = thinking {
                        usage = usage.reasoning(Part::Included(thinking));
                    }
                    let seconds = (self.started.elapsed().as_secs_f64() * 10.0).round() / 10.0;
                    let answer = json!({ "tool": self.tool, "cutOff": cut_off, "tokensIn": self.input, "tokensOut": output, "thinking": thinking, "seconds": seconds });
                    self.answers
                        .lock()
                        .unwrap_or_else(PoisonError::into_inner)
                        .push(answer);
                    return Ok(Piece::End { cut_off, usage });
                }
                _ => {}
            }
        }
    }
}

impl Provider for CommandLine<'_> {
    type Error = Lost;

    async fn answer(&self, request: &ModelRequest<'_>) -> Result<Reply, Lost> {
        let mut answer = self.ask(request)?;
        let mut calls: Vec<ToolCall> = Vec::new();
        loop {
            match answer.next().await? {
                Piece::Call { name } => calls.push(ToolCall {
                    name,
                    arguments: String::new(),
                }),
                Piece::Arguments(bytes) => {
                    if let Some(call) = calls.last_mut() {
                        call.arguments.push_str(&String::from_utf8_lossy(&bytes));
                    }
                }
                Piece::End { cut_off, usage } => {
                    return Ok(Reply {
                        calls,
                        cut_off,
                        usage,
                    })
                }
                _ => {}
            }
        }
    }
}

impl StreamingProvider for CommandLine<'_> {
    type Parts = Answer;

    async fn stream(&self, request: &ModelRequest<'_>) -> Result<Answer, Lost> {
        self.ask(request)
    }
}

/// One run to make.
struct Run<'a> {
    request: &'a Request,
    model: String,
    how: &'static str,
    name: String,
}

/// Makes one run and gives its line for the recording. `Err` when a call was lost: such a run is not recorded.
fn make(corpus: &Corpus, desk: &Desk, told: &str, run: &Run<'_>) -> Result<Value, Lost> {
    let request = run.request;
    let kit = corpus.kit(request);
    let began = SystemTime::now().duration_since(UNIX_EPOCH);
    let began = began.unwrap_or_default().as_secs();
    let model = CommandLine {
        desk,
        model: run.model.clone(),
        answers: Arc::default(),
    };
    let mut page = corpus.page(request);
    let drawing = corpus.drawing(request);
    let mut attempts = Vec::new();
    let lost = if run.how == "stream" {
        let mut stream = kit
            .streaming
            .stream(&model, &mut page, &drawing, &mut attempts);
        loop {
            match now(stream.next()) {
                Ok(Some(_)) => {}
                Ok(None) => break None,
                Err(error) => break Some(error),
            }
        }
    } else {
        now(kit.whole.draw(&model, &mut page, &drawing, &mut attempts)).err()
    };
    if let Some(DrawError::Provider(lost)) = lost {
        return Err(lost);
    }
    let outcomes: Vec<String> = attempts
        .iter()
        .map(|attempt| word(&attempt.outcome))
        .collect();
    let answers = model
        .answers
        .lock()
        .unwrap_or_else(PoisonError::into_inner)
        .clone();
    Ok(
        json!({ "run": run.name, "request": request.id, "model": run.model, "how": run.how, "began": began, "told": told, "outcomes": outcomes, "calls": answers }),
    )
}

fn option(arguments: &[String], name: &str) -> Option<String> {
    let at = arguments.iter().position(|argument| argument == name)?;
    arguments.get(at + 1).cloned()
}

/// The requests of this folder, or with `--requests <file.json>` others. `--catalog <name>=<catalog.json>,<instructions.md>`
/// adds a catalog for them.
fn corpus_of(arguments: &[String]) -> Result<Corpus, String> {
    let whole = |corpus: Corpus| {
        if arguments
            .iter()
            .any(|argument| argument == "--whole-schema")
        {
            corpus.whole_schema()
        } else {
            corpus
        }
    };
    let Some(requests) = option(arguments, "--requests") else {
        return Ok(whole(Corpus::load()));
    };
    let mut more = Vec::new();
    if let Some(catalog) = option(arguments, "--catalog") {
        let parts = catalog
            .split_once('=')
            .and_then(|(name, files)| Some((name, files.split_once(',')?)));
        let (name, (document, instructions)) =
            parts.ok_or("--catalog takes <name>=<catalog.json>,<instructions.md>")?;
        let text =
            |file: &str| std::fs::read_to_string(file).map_err(|error| format!("{file}: {error}"));
        let document = serde_json::from_str(&text(document)?).map_err(|error| error.to_string())?;
        // A kit keeps its instructions for as long as the program runs, and this one reads them only now.
        more.push((
            name.to_owned(),
            document,
            &*Box::leak(text(instructions)?.into_boxed_str()),
        ));
    }
    Ok(whole(Corpus::with(std::path::Path::new(&requests), more)))
}

/// The runs of every recording that the arguments name.
fn recorded_in(arguments: &[String]) -> Vec<Value> {
    let named: Vec<String> = ["--requests", "--catalog"]
        .iter()
        .filter_map(|name| option(arguments, name))
        .collect();
    let files = arguments[1..]
        .iter()
        .filter(|argument| !argument.starts_with("--") && !named.contains(argument));
    files
        .flat_map(|file| {
            let text = std::fs::read_to_string(file);
            runs_of(&text.unwrap_or_else(|error| panic!("{file}: {error}")))
        })
        .collect()
}

fn record(arguments: &[String]) -> Result<(), String> {
    let corpus = corpus_of(arguments)?;
    let out = PathBuf::from(option(arguments, "--out").ok_or("record needs --out <file.jsonl>")?);
    let only = option(arguments, "--only");
    let only: Option<Vec<&str>> = only.as_deref().map(|ids| ids.split(',').collect());
    let has = |name: &str| arguments.iter().any(|argument| argument == name);
    let plan = option(arguments, "--plan").unwrap_or_else(|| PLAN.to_owned());
    let limit = option(arguments, "--calls").map_or(Ok(300), |calls| calls.parse::<usize>());
    let at_once = option(arguments, "--at-once").map_or(Ok(4), |count| count.parse::<usize>());
    let at_once = at_once.map_err(|error| error.to_string())?.clamp(1, 4);
    let recorded = std::fs::read_to_string(&out).unwrap_or_default();
    let done: HashSet<String> = runs_of(&recorded)
        .iter()
        .filter_map(|run| run["run"].as_str().map(str::to_owned))
        .collect();

    let mut queue = VecDeque::new();
    for request in &corpus.requests {
        let wanted = only.as_ref().map_or(
            (!has("--held") || request.held) && (!has("--open") || !request.held),
            |ids| ids.contains(&request.id.as_str()),
        );
        if !wanted {
            continue;
        }
        for model in plan.split(',') {
            let (model, counts) = model
                .split_once(':')
                .ok_or("a plan is model:draws+streams,...")?;
            let (draws, streams) = counts
                .split_once('+')
                .ok_or("a plan is model:draws+streams,...")?;
            let counts = [("draw", draws), ("stream", streams)];
            let mut number = 0;
            for (how, count) in counts {
                for _ in 0..count.parse::<usize>().map_err(|error| error.to_string())? {
                    number += 1;
                    let name = format!(
                        "{}.{}.{number}",
                        request.id,
                        model.trim_start_matches("claude-")
                    );
                    if !done.contains(&name) {
                        queue.push_back(Run {
                            request,
                            model: model.to_owned(),
                            how,
                            name,
                        });
                    }
                }
            }
        }
    }
    let folder = std::env::temp_dir().join(format!("forma-agent-ui-evals-{}", std::process::id()));
    std::fs::create_dir_all(folder.join("empty")).map_err(|error| error.to_string())?;
    let desk = Desk {
        folder,
        calls: AtomicUsize::new(0),
        limit: limit.map_err(|error| error.to_string())?,
        stopped: Mutex::new(None),
        ledger: option(arguments, "--ledger").map(PathBuf::from),
    };
    let told = told_in_all(&corpus);
    println!(
        "{} runs to make, {} are there. The models are told {told}.",
        queue.len(),
        done.len()
    );
    let file = OpenOptions::new()
        .create(true)
        .append(true)
        .open(&out)
        .map_err(|error| error.to_string())?;
    let (queue, file) = (Mutex::new(queue), Mutex::new(file));
    std::thread::scope(|scope| {
        for _ in 0..at_once {
            scope.spawn(|| loop {
                let next = queue
                    .lock()
                    .unwrap_or_else(PoisonError::into_inner)
                    .pop_front();
                let Some(run) = next else {
                    return;
                };
                let mut made = make(&corpus, &desk, &told, &run);
                if let Err(Lost::Failed(why)) = &made {
                    // Once more for a call that was dropped.
                    println!("{}: {why}. Once more.", run.name);
                    made = make(&corpus, &desk, &told, &run);
                }
                match made {
                    Ok(line) => {
                        println!("{} {} {}", run.name, run.how, line["outcomes"]);
                        let mut file = file.lock().unwrap_or_else(PoisonError::into_inner);
                        writeln!(file, "{line}").expect("the recording can be written");
                    }
                    Err(Lost::Limit(why)) => {
                        *desk.stopped.lock().unwrap_or_else(PoisonError::into_inner) = Some(why);
                        return;
                    }
                    Err(Lost::Failed(why)) => println!("{}: NOT RECORDED, {why}", run.name),
                }
            });
        }
    });
    let _ = std::fs::remove_dir_all(&desk.folder);
    let calls = desk.calls.load(Ordering::SeqCst).min(desk.limit);
    println!("{calls} calls were made.");
    let stopped = desk
        .stopped
        .lock()
        .unwrap_or_else(PoisonError::into_inner)
        .take();
    stopped.map_or(Ok(()), |why| Err(format!("stopped: {why}")))
}

fn main() -> Result<(), String> {
    let arguments: Vec<String> = std::env::args().skip(1).collect();
    match arguments.first().map(String::as_str) {
        Some("record") => record(&arguments),
        Some("report") => {
            let corpus = corpus_of(&arguments)?;
            let stage = screen::Stage::new(&corpus);
            let runs = recorded_in(&arguments);
            let ran: Vec<_> = runs.iter().map(|run| replay::replay(&corpus, &stage, run)).collect();
            println!("{}", report::tables(&ran, arguments.iter().any(|argument| argument == "--each")));
            Ok(())
        }
        Some("told") => {
            // The two names of `recording/told.json`, for the text of today and these recorded answers.
            let corpus = corpus_of(&arguments)?;
            let runs = recorded_in(&arguments);
            println!("{:#}", json!({ "told": told_in_all(&corpus), "repairs": repairs_in_all(&corpus, &runs) }));
            Ok(())
        }
        Some("print") => {
            // What a model is told for one request, without asking it.
            let corpus = corpus_of(&arguments)?;
            let request = corpus.request(arguments.get(1).ok_or("print needs the id of a request")?);
            let kit = &corpus.kit(request).whole;
            let model = forma_a2ui::agent::Recorded::new([]);
            let asked = now(kit.draw(&model, &mut corpus.page(request), &corpus.drawing(request), &mut Vec::new()));
            assert!(asked.is_err());
            let asked = &model.asked()[0];
            println!("{}\n\n---- the tool\n{}\n\n---- the conversation", asked.system, json!(asked.tool));
            for message in &asked.messages {
                if let Message::User(text) = message {
                    println!("{text}\n");
                }
            }
            Ok(())
        }
        Some("screen") => {
            // What a person finds after one recorded run: the words, the controls, and what the request is still owed.
            let corpus = corpus_of(&arguments)?;
            let stage = screen::Stage::new(&corpus);
            let (file, name) = (arguments.get(1).ok_or("screen needs <file.jsonl> <run>")?, arguments.get(2).ok_or("screen needs <file.jsonl> <run>")?);
            let runs = runs_of(&std::fs::read_to_string(file).map_err(|error| error.to_string())?);
            let run = runs.iter().find(|run| run["run"] == name.as_str()).ok_or("no such run")?;
            let ran = replay::replay(&corpus, &stage, run);
            let screen = screen::Screen::read(&ran.after, &ran.request.surface, &stage)?;
            println!("{}\n", screen.text);
            for control in &screen.controls {
                println!("{:?} {:?} {:?} {:?} sends {:?}", control.kind, control.name, control.value, control.options, screen.sends(control));
            }
            println!("\nowed and not there: {:?}", ran.missing);
            Ok(())
        }
        Some("paint") => {
            // The message that paints the surface as it stands after one recorded run: what a server draws first.
            let corpus = corpus_of(&arguments)?;
            let stage = screen::Stage::new(&corpus);
            let (file, name) = (arguments.get(1).ok_or("paint needs <file.jsonl> <run>")?, arguments.get(2).ok_or("paint needs <file.jsonl> <run>")?);
            let runs = runs_of(&std::fs::read_to_string(file).map_err(|error| error.to_string())?);
            let run = runs.iter().find(|run| run["run"] == name.as_str()).ok_or("no such run")?;
            let ran = replay::replay(&corpus, &stage, run);
            let paint = replay::paint(&ran.after, &ran.request.surface).ok_or("the run left no surface")?;
            println!("{}", json!({ "run": name, "messages": [paint] }));
            Ok(())
        }
        Some("said") => {
            // What a model was told in each call of one recorded run, as the kit says it today.
            let corpus = corpus_of(&arguments)?;
            let (file, name) = (arguments.get(1).ok_or("said needs <file.jsonl> <run>")?, arguments.get(2).ok_or("said needs <file.jsonl> <run>")?);
            let runs = runs_of(&std::fs::read_to_string(file).map_err(|error| error.to_string())?);
            let run = runs.iter().find(|run| run["run"] == name.as_str()).ok_or("no such run")?;
            for (call, asked) in asked(&corpus, run).1.iter().enumerate() {
                let said = asked.messages.iter().filter_map(|message| match message {
                    Message::User(text) => Some(text.as_str()),
                    _ => None,
                });
                println!("---- call {}\n{}\n", call + 1, said.collect::<Vec<_>>().join("\n\n"));
            }
            Ok(())
        }
        _ => Err("usage: record_surfaces record --out <file.jsonl> ... | report <file.jsonl>... [--each] | told <file.jsonl>... | print <id> | said <file.jsonl> <run> | screen <file.jsonl> <run> | paint <file.jsonl> <run>".to_owned()),
    }
}
