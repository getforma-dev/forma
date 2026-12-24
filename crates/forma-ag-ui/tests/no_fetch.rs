//! An address in a request is text. Nothing in this crate could open it.

mod support;

use std::collections::BTreeSet;
use std::path::{Path, PathBuf};
use std::process::Command;

use forma_ag_ui::{MemoryThreadStore, RunEndpoint};
use serde_json::{json, Value};
use support::http::{ask, dropped, Server};

/// Sends a question with these parts, and gives back the parts the agent got.
async fn passed_on(parts: &Value) -> Value {
    let server = Server::answering(RunEndpoint::new(MemoryThreadStore::new()));
    let mut input = ask("t", "");
    input["messages"][0]["content"] = parts.clone();
    let events = server.run("ada", &input).await;
    assert_eq!(dropped(&events), [""; 0]);
    let sent = serde_json::to_string(&events).unwrap();
    assert!(
        !sent.contains("169.254") && !sent.contains("file-1"),
        "{sent}"
    );
    let message = serde_json::to_value(server.last_input().question().unwrap()).unwrap();
    message["content"].clone()
}

#[tokio::test]
async fn a_url_media_source_is_passed_on_unfetched() {
    // A listener of the test's own: had anything fetched, it would have called.
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let local = format!("http://{}/secret", listener.local_addr().unwrap());
    let source = |url: &str| json!({"type": "url", "value": url});
    let parts = json!([
        {"type": "image", "source": source("http://169.254.169.254/latest/meta-data/iam/security-credentials/")},
        {"type": "document", "source": source(&local)},
        {"type": "audio", "source": source("file:///etc/passwd")},
        {"type": "video", "source": source("not an address")},
    ]);
    assert_eq!(passed_on(&parts).await, parts);
    let called =
        tokio::time::timeout(std::time::Duration::from_millis(50), listener.accept()).await;
    assert!(called.is_err(), "something fetched the address");
}

#[tokio::test]
async fn a_file_handle_is_passed_on_unread() {
    let parts = json!([
        {"type": "document", "source": {"type": "file", "value": "file-1", "provider": "openai"}},
        {"type": "image", "source": {"type": "file", "value": "gs://169.254.169.254/x?y=\u{0}", "provider": "nobody"}},
    ]);
    assert_eq!(passed_on(&parts).await, parts);
}

/// Every crate a server gets with this one, all features on. None opens a
/// connection. A new name here needs a look at what it does.
const CRATES: [&str; 31] = [
    "axum",
    "axum-core",
    "bytes",
    "forma-ag-ui",
    "futures-core",
    "futures-task",
    "futures-util",
    "http",
    "http-body",
    "http-body-util",
    "itoa",
    "matchit",
    "memchr",
    "mime",
    "percent-encoding",
    "pin-project-lite",
    "proc-macro2",
    "quote",
    "serde",
    "serde_core",
    "serde_derive",
    "serde_json",
    "slab",
    "syn",
    "sync_wrapper",
    "tokio",
    "tower",
    "tower-layer",
    "tower-service",
    "unicode-ident",
    "zmij",
];

#[test]
fn the_dependency_graph_holds_no_http_client() {
    let output = Command::new(env!("CARGO"))
        .args([
            "tree",
            "--locked",
            "--offline",
            "-p",
            "forma-ag-ui",
            "--all-features",
        ])
        .args(["-e", "normal", "--prefix", "none", "--format", "{p}|{f}"])
        .current_dir(env!("CARGO_MANIFEST_DIR"))
        .output()
        .expect("cargo runs");
    let tree = String::from_utf8_lossy(&output.stdout);
    let errors = String::from_utf8_lossy(&output.stderr);
    assert!(output.status.success(), "{errors}");
    let names: BTreeSet<&str> = tree
        .lines()
        .filter_map(|line| line.split_whitespace().next())
        .collect();
    let known: BTreeSet<&str> = CRATES.into();
    assert_eq!(names, known);
    // Tokio can open sockets, but only with a feature that is off.
    let tokio = tree
        .lines()
        .find(|line| line.starts_with("tokio "))
        .unwrap();
    let features: Vec<_> = tokio.split('|').nth(1).unwrap().split([',', ' ']).collect();
    assert!(features.contains(&"sync"), "{tokio}");
    assert!(
        !features
            .iter()
            .any(|name| ["net", "full", "process"].contains(name)),
        "{tokio}"
    );

    // The standard library can too, without a dependency.
    let mut files = Vec::new();
    sources(
        &Path::new(env!("CARGO_MANIFEST_DIR")).join("src"),
        &mut files,
    );
    assert!(files.len() > 10);
    for file in files {
        let text = std::fs::read_to_string(&file).unwrap();
        for name in [
            "std::net",
            "TcpStream",
            "UdpSocket",
            "ToSocketAddrs",
            "std::process",
            "std::fs",
            "std::env",
        ] {
            assert!(!text.contains(name), "{name} in {}", file.display());
        }
    }
}

fn sources(folder: &Path, found: &mut Vec<PathBuf>) {
    for entry in std::fs::read_dir(folder).unwrap() {
        let path = entry.unwrap().path();
        if path.is_dir() {
            sources(&path, found);
        } else if path.extension().is_some_and(|extension| extension == "rs") {
            found.push(path);
        }
    }
}
