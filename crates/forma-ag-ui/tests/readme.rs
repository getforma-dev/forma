//! The README of the crate: its smallest agent stands here word for word, where it is compiled, and a test sends it
//! the request that the README shows and reads what the README says that one sees. The documentation of the crate
//! begins with the same lines, as a doctest.
#![allow(dead_code, clippy::unwrap_used, clippy::expect_used)]

use axum::body::{to_bytes, Body};
use axum::http::{Request, StatusCode};
use tower::ServiceExt;

const README: &str = include_str!("../README.md");

/// The program of the README.
#[rustfmt::skip] // as the README has it
mod smallest {
    use axum::extract::FromRequestParts;
    use axum::http::{request::Parts, StatusCode};
    use axum::{routing::post, Router};
    use forma_ag_ui::{MemoryThreadStore, Owner, Rejection, RunEndpoint, RunRequest, RunStream};

    /// Your sign-in. Threads and limits are kept by what it gives as the key.
    struct Session {
        user_id: String,
    }

    impl<S: Sync> FromRequestParts<S> for Session {
        type Rejection = StatusCode;

        async fn from_request_parts(_: &mut Parts, _: &S) -> Result<Self, StatusCode> {
            // Read your session here, and never a header that a page may set as it likes.
            Ok(Self { user_id: "ada".to_owned() })
        }
    }

    impl Owner for Session {
        fn owner_key(&self) -> String {
            self.user_id.clone()
        }
    }

    /// The agent: one request is one run, and its events are the response.
    async fn agent(request: RunRequest<Session>) -> Result<RunStream, Rejection> {
        request
            .respond(|input, mut run| async move {
                let id = format!("{}/answer", input.run_id());
                if run.text(id, "Two changes went out today.").await.is_ok() {
                    let _ = run.complete().await;
                }
            })
            .await
    }

    pub(super) fn app() -> Router {
        let endpoint = RunEndpoint::new(MemoryThreadStore::new());
        Router::new().route("/agent", post(agent)).with_state(endpoint)
    }

    #[tokio::main]
    async fn main() -> std::io::Result<()> {
        let listener = tokio::net::TcpListener::bind("127.0.0.1:3000").await?;
        axum::serve(listener, app()).await
    }
}

/// The names that the table of the README gives, each with its whole path. The compiler holds every one of them to what
/// the crate exports, and a test holds the table to this list.
macro_rules! names {
    ($($($part:ident)::+),+ $(,)?) => {
        $(
            #[allow(unused_imports)]
            use forma_ag_ui::$($part)::+ as _;
        )+
        const NAMES: &[&str] = &[$(stringify!($($part)::+)),+];
    };
}

names! {
    Run, RunIds, Sink, Sequencer, types, schema, check, sse, parse_input, TrustPolicy,
    DefaultTrustPolicy, TrustedInput, ThreadStore, MemoryThreadStore, NoThreadStore, Thread,
    types::Interrupt, Answer, rfc3339, Audit, AuditSink, JsonLines, Limits, RunBudget,
    RunEndpoint, RunRequest, RunStream, Owner, testing::TestPage,
}

/// The code of a text, line by line, without its indentation and its empty lines.
fn lines(text: &str) -> Vec<&str> {
    text.lines()
        .map(str::trim)
        .filter(|line| !line.is_empty())
        .collect()
}

/// The block of the README that is fenced as this language and that has these words.
fn block<'a>(language: &str, with: &str) -> &'a str {
    let fence = format!("```{language}\n");
    let mut blocks = README
        .split(fence.as_str())
        .skip(1)
        .filter_map(|rest| rest.split("\n```").next());
    blocks
        .find(|block| block.contains(with))
        .unwrap_or_else(|| panic!("the README has no {language} block with {with}"))
}

#[test]
fn the_program_of_the_readme_stands_here_and_at_the_head_of_the_documentation_word_for_word() {
    let program = lines(block("rust", "fn main"));
    // `app` is called by the test below, which the README does not say.
    let here: Vec<&str> = lines(include_str!("readme.rs"))
        .into_iter()
        .map(|line| line.trim_start_matches("pub(super) "))
        .collect();
    assert!(
        here.windows(program.len()).any(|window| window == program),
        "the program of the README is not in this file"
    );

    // The doctest of `src/lib.rs` is the same program. What it adds is hidden there: the lines that begin with `#`.
    let documented = include_str!("../src/lib.rs")
        .split("//! ```no_run\n")
        .nth(1)
        .and_then(|rest| rest.split("//! ```").next());
    let documented = documented
        .expect("the documentation of the crate begins with a program")
        .lines();
    let documented: Vec<&str> = documented
        .map(|line| line.trim_start_matches("//!").trim())
        .collect();
    let shown: Vec<&str> = documented
        .iter()
        .copied()
        .filter(|line| !line.is_empty() && !line.starts_with('#') || line.starts_with("#["))
        .collect();
    assert_eq!(shown, program);
    // And the README has one program, so the comparison is with all of its Rust.
    assert_eq!(README.matches("```rust\n").count(), 1);
}

#[tokio::test]
async fn the_request_of_the_readme_is_answered_with_the_events_that_it_shows() {
    // The request, as the README gives it to curl.
    let command = block("sh", "curl");
    let body = command
        .split("-d '")
        .nth(1)
        .and_then(|rest| rest.split('\'').next())
        .expect("a body");
    let header = |name: &str| {
        let value = command
            .split(&format!("-H '{name}: "))
            .nth(1)
            .and_then(|rest| rest.split('\'').next());
        value
            .unwrap_or_else(|| panic!("the command sends {name}"))
            .to_owned()
    };
    assert!(command.contains("http://127.0.0.1:3000/agent"));
    let request = Request::post("/agent")
        .header("host", "127.0.0.1:3000")
        .header("content-type", header("content-type"))
        .header("origin", header("origin"))
        .body(Body::from(body.to_owned()))
        .unwrap();
    let response = smallest::app().oneshot(request).await.unwrap();
    assert_eq!(response.status(), StatusCode::OK);
    let stream = String::from_utf8(
        to_bytes(response.into_body(), 1 << 20)
            .await
            .unwrap()
            .to_vec(),
    )
    .unwrap();
    assert_eq!(
        stream.trim_end(),
        block("text", "RUN_STARTED").trim_end(),
        "what the README says that one sees"
    );

    // And without the header that says where the request comes from, it is refused, as the README says.
    let request = Request::post("/agent")
        .header("host", "127.0.0.1:3000")
        .header("content-type", "application/json")
        .body(Body::from(body.to_owned()))
        .unwrap();
    let refused = smallest::app().oneshot(request).await.unwrap();
    assert_eq!(refused.status(), StatusCode::FORBIDDEN);
    assert!(README.contains("Without the `origin` the answer is a 403"));
}

#[test]
fn the_table_of_the_readme_names_every_feature_and_every_name_that_the_crate_gives() {
    // It is the page of the crate, and no guide: the rule is fewer than 150 lines.
    assert!(
        README.lines().count() < 150,
        "{} lines",
        README.lines().count()
    );
    let manifest = include_str!("../Cargo.toml");
    let features = manifest
        .split("[features]\n")
        .nth(1)
        .and_then(|rest| rest.split("\n[").next())
        .expect("the features");
    let features = features
        .lines()
        .filter_map(|line| line.split_once(" = "))
        .map(|(name, _)| name);
    for feature in features.filter(|name| *name != "default") {
        assert!(
            README.contains(&format!("| `{feature}` |")),
            "the README has no row for the feature {feature}"
        );
    }
    // The names of the table are those of the list above, each once, and the compiler holds that list.
    let table = README
        .split("## What it has\n\n")
        .nth(1)
        .and_then(|rest| rest.split("\n\n").next())
        .expect("the table");
    let mut given: Vec<&str> = Vec::new();
    for row in table.lines().skip(2) {
        let cell = row.split(" | ").nth(1).expect("a row has its names");
        given.extend(cell.split('`').skip(1).step_by(2));
    }
    given.sort_unstable();
    let mut exported: Vec<String> = NAMES.iter().map(|name| name.replace(' ', "")).collect();
    exported.sort_unstable();
    assert_eq!(given, exported);
}

/// A heading as an address: lower case, without what is neither a letter, a digit, `_`, `-` nor a space, and a `-`
/// for each space. It is the rule that `scripts/agent-ui-guides.mjs` holds the guides to.
fn address_of(heading: &str) -> String {
    let shown = heading.replace(['`', '*'], "").to_lowercase();
    let kept = shown
        .chars()
        .filter(|letter| letter.is_alphanumeric() || "_- ".contains(*letter));
    kept.map(|letter| if letter == ' ' { '-' } else { letter })
        .collect()
}

#[test]
fn every_link_of_the_readme_leads_to_a_file_and_to_a_heading_that_is_there() {
    let folder = std::path::Path::new(env!("CARGO_MANIFEST_DIR"));
    let mut followed = 0;
    for link in README.split("](").skip(1) {
        let href = link.split(')').next().expect("a link ends");
        if href.starts_with("https://") {
            continue;
        }
        let (file, anchor) = href
            .split_once('#')
            .map_or((href, None), |(file, anchor)| (file, Some(anchor)));
        let target = folder.join(file);
        assert!(target.exists(), "{href}: there is no such file");
        if let Some(anchor) = anchor {
            let text = std::fs::read_to_string(&target).expect("a text");
            let mut headings = text.lines().filter_map(|line| {
                line.trim_start_matches('#')
                    .strip_prefix(' ')
                    .filter(|_| line.starts_with('#'))
            });
            assert!(
                headings.any(|heading| address_of(heading) == anchor),
                "{href}: there is no such heading"
            );
        }
        followed += 1;
    }
    assert!(followed >= 15, "{followed} links were followed");
    assert_eq!(
        address_of("A surface in the runs of `forma-ag-ui`"),
        "a-surface-in-the-runs-of-forma-ag-ui"
    );
    assert_eq!(
        address_of("What became of it: the outcomes"),
        "what-became-of-it-the-outcomes"
    );
}
