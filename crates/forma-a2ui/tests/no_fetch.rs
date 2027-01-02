//! An address that came in a request or from a model is text. Nothing that a server gets with this crate could open it.
#![allow(clippy::unwrap_used, clippy::expect_used)]

use std::collections::BTreeSet;
use std::path::{Path, PathBuf};
use std::process::Command;

/// Every crate a server gets with this one, all features on. None asks for an address: `hyper` and `tokio` are here to
/// answer. A new name needs a look at what it does.
const CRATES: [&str; 76] = [
    "atomic-waker",
    "axum",
    "axum-core",
    "base64",
    "block-buffer",
    "bytes",
    "cfg-if",
    "const-oid",
    "cpufeatures",
    "crypto-common",
    "digest",
    "form_urlencoded",
    "forma-a2ui",
    "forma-ag-ui",
    "forma-ir",
    "forma-ir-derive",
    "forma-server",
    "futures-core",
    "futures-task",
    "futures-util",
    "getrandom",
    "http",
    "http-body",
    "http-body-util",
    "httparse",
    "httpdate",
    "hybrid-array",
    "hyper",
    "hyper-util",
    "itoa",
    "libc",
    "log",
    "matchit",
    "memchr",
    "mime",
    "mime_guess",
    "mio",
    "once_cell",
    "percent-encoding",
    "pin-project-lite",
    "proc-macro2",
    "quote",
    "regex-lite",
    "ring",
    "rust-embed",
    "rust-embed-impl",
    "rust-embed-utils",
    "ryu",
    "ryu-js",
    "same-file",
    "serde",
    "serde_core",
    "serde_derive",
    "serde_json",
    "serde_path_to_error",
    "serde_urlencoded",
    "sha2",
    "slab",
    "smallvec",
    "socket2",
    "syn",
    "sync_wrapper",
    "tokio",
    "tokio-macros",
    "tower",
    "tower-layer",
    "tower-service",
    "tracing",
    "tracing-attributes",
    "tracing-core",
    "typenum",
    "unicase",
    "unicode-ident",
    "untrusted",
    "walkdir",
    "zmij",
];

/// What some of them need on Windows alone.
fn is_of_windows(name: &str) -> bool {
    name.starts_with("windows") || name == "winapi-util"
}

#[test]
fn the_dependency_graph_holds_no_http_client() {
    let output = Command::new(env!("CARGO"))
        .args(["tree", "--locked", "--offline", "-p", "forma-a2ui"])
        .args(["--all-features", "-e", "normal"])
        .args(["--prefix", "none", "--format", "{p}|{f}"])
        .current_dir(env!("CARGO_MANIFEST_DIR"))
        .output()
        .expect("cargo runs");
    let tree = String::from_utf8_lossy(&output.stdout);
    let errors = String::from_utf8_lossy(&output.stderr);
    assert!(output.status.success(), "{errors}");
    let names = tree
        .lines()
        .filter_map(|line| line.split_whitespace().next());
    let names: BTreeSet<&str> = names.filter(|name| !is_of_windows(name)).collect();
    let new: Vec<_> = names.difference(&BTreeSet::from(CRATES)).copied().collect();
    assert!(new.is_empty(), "{new:?}");
    // These could be clients, and only with features that are off.
    for (name, on, off) in [
        ("hyper", "server", "client"),
        ("hyper-util", "server", "client"),
        ("tokio", "net", "process"),
    ] {
        let line = tree
            .lines()
            .find(|line| line.split(' ').next() == Some(name));
        let line = line.expect(name);
        let features = line.split('|').nth(1).unwrap().split([',', ' ']);
        let features: Vec<_> = features.collect();
        assert!(features.contains(&on), "{line}");
        let is_off = |it: &&str| !it.starts_with(off) && *it != "full";
        assert!(features.iter().all(is_off), "{line}");
    }

    // `tokio` and the standard library can connect, without any of these. `forma-server` comes with the feature `server`.
    for folder in ["src", "../forma-server/src"] {
        let mut files = Vec::new();
        let folder = Path::new(env!("CARGO_MANIFEST_DIR")).join(folder);
        sources(&folder, &mut files);
        assert!(files.len() > 10);
        for file in files {
            let text = std::fs::read_to_string(&file).unwrap();
            for name in ["TcpStream", "UdpSocket", "UnixStream", "ToSocketAddrs"] {
                assert!(!text.contains(name), "{name} in {}", file.display());
            }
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
