//! What this server's side says about one input after the other, for the test that asks the browser's side the
//! same: `e2e/agent-ui/fuzz.test.mjs`. It reads one JSON object on a line and writes one answer on a line.
//!
//! | Input | Answer |
//! |---|---|
//! | `{ "catalogs": [document] }` | `null`. The messages after it are judged with these |
//! | `{ "messages": [message] }` | For each settings why every message is refused, or `null`, and what the surfaces hold in the end |
//! | `{ "pattern": text }` | Why the pattern is refused, or `null` |
//! | `{ "markdown": text }` | What the text is when it is read as Markdown: the tree of a page's reader |
//! | `{ "state": value, "patch": [operation], "result": value }` | Whether the patch applies and gives this result |

use std::io::{self, BufRead, Write};
use std::sync::Arc;

use forma_a2ui::{
    check_pattern, markdown_tree, read_older_keys, refusal_of, Catalog, Scope, SurfaceState,
    ValidationConfig, Validator,
};
use forma_ag_ui::Sequencer;
use serde_json::{json, Map, Value};

fn judged(messages: &[Value], catalogs: &[Arc<Catalog>], config: ValidationConfig) -> Value {
    let mut page = Validator::new(catalogs.to_vec(), config);
    let mut verdict = |message: &Value| {
        let id = message["updateComponents"]["surfaceId"].as_str();
        let default = id.and_then(|id| page.surface(id)?.catalog_id().map(str::to_owned));
        let mut message = message.clone();
        // A page does this by itself.
        read_older_keys(&mut message, &Scope::new(catalogs, default.as_deref()));
        let problems = page.check(&message).err()?;
        Some(refusal_of(&problems)?.message)
    };
    let verdicts: Vec<Option<String>> = messages.iter().map(&mut verdict).collect();
    let components = |surface: &SurfaceState| -> Map<String, Value> {
        let ids = surface.component_ids();
        ids.filter_map(|id| Some((id.to_owned(), surface.component(id)?.clone())))
            .collect()
    };
    let surfaces: Map<String, Value> = page
        .surface_ids()
        .filter_map(|id| {
            let surface = page.surface(id)?;
            let held = json!({ "components": components(surface), "data": surface.data() });
            Some((id.to_owned(), held))
        })
        .collect();
    json!({ "verdicts": verdicts, "surfaces": surfaces })
}

/// The guard of a run applies every change to the state it holds, and `test` asks what that is.
fn patched(state: &Value, patch: &Value, result: &Value) -> Option<bool> {
    let mut run = Sequencer::new(&[], None).ok()?;
    let mut takes = |event: Value| {
        let event = serde_json::from_value(event).ok()?;
        run.check(&event).ok()
    };
    takes(
        json!({ "type": "RUN_STARTED", "threadId": "t", "runId": "r", "protocolVersion": "1.0" }),
    )?;
    takes(json!({ "type": "STATE_SNAPSHOT", "snapshot": state }))?;
    takes(json!({ "type": "STATE_DELTA", "delta": patch }))?;
    let asks = json!([{ "op": "test", "path": "", "value": result }]);
    Some(takes(json!({ "type": "STATE_DELTA", "delta": asks })).is_some())
}

fn main() -> io::Result<()> {
    let mut catalogs = Vec::new();
    let mut out = io::stdout().lock();
    for line in io::stdin().lock().lines() {
        let input: Value = serde_json::from_str(&line?)?;
        let answer = if let Some(documents) = input["catalogs"].as_array() {
            let read = documents.iter().map(Catalog::from_json);
            let read: Result<Vec<_>, _> = read.map(|catalog| catalog.map(Arc::new)).collect();
            catalogs = read.map_err(io::Error::other)?;
            Value::Null
        } else if let Some(messages) = input["messages"].as_array() {
            json!({
                "forma": judged(messages, &catalogs, ValidationConfig::forma()),
                "strict": judged(messages, &catalogs, ValidationConfig::strict()),
            })
        } else if let Some(pattern) = input["pattern"].as_str() {
            json!(check_pattern(pattern).err().map(|refusal| refusal.word()))
        } else if let Some(text) = input["markdown"].as_str() {
            markdown_tree(text)
        } else {
            json!(patched(&input["state"], &input["patch"], &input["result"]))
        };
        writeln!(out, "{answer}")?;
        out.flush()?;
    }
    Ok(())
}
