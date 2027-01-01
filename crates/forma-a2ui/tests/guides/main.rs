//! The guides of `docs/agent-ui`. Every Rust block of a guide stands in the module of that guide, word for word,
//! where it is compiled and where the tests of the module run it. So a guide cannot show what does not work.
//!
//! For a new guide: a file here, a `mod` line for it, and a line in `GUIDES`. `kit` has what the modules share: a
//! page that was built, a person, and a server. What a guide shows of `forma-ag-ui` alone may stand in a test of that
//! crate, which its own tests then run: the line of the guide names that file too.
// A guide logs with `eprintln!`, where an application has a logger of its own.
#![allow(clippy::unwrap_used, clippy::expect_used, clippy::print_stderr)]

mod by_hand_server;
mod components;
mod conversation;
mod first_response;
mod kit;
mod look;
mod models;
mod questions;
mod screens;
mod security;
mod tables;
mod testing;

/// A guide with its module, both as text.
macro_rules! guide {
    ($guide:literal, $module:literal) => {
        ($guide, include_str!(concat!("../../../../docs/agent-ui/", $guide)), include_str!($module))
    };
    // With the part of it that a test of `forma-ag-ui` holds, formatted as the modules here are.
    ($guide:literal, $module:literal, $also:literal) => {
        (
            $guide,
            include_str!(concat!("../../../../docs/agent-ui/", $guide)),
            concat!(include_str!($module), include_str!(concat!("../../../forma-ag-ui/tests/", $also))),
        )
    };
}

/// Every guide that shows Rust. `scripts/agent-ui-guides.test.mjs` holds that none is missing here.
const GUIDES: &[(&str, &str, &str)] = &[
    guide!("by-hand-server.md", "by_hand_server.rs", "by_hand/main.rs"),
    guide!("components.md", "components.rs"),
    guide!("conversation.md", "conversation.rs"),
    guide!("first-response.md", "first_response.rs"),
    guide!("look.md", "look.rs"),
    guide!("models.md", "models.rs"),
    guide!("questions.md", "questions.rs"),
    guide!("screens.md", "screens.rs"),
    guide!("security.md", "security.rs"),
    guide!("tables.md", "tables.rs"),
    guide!("testing.md", "testing.rs"),
];

/// The code of a text, line by line, without its indentation and its empty lines.
fn lines(text: &str) -> Vec<&str> {
    text.lines().map(str::trim).filter(|line| !line.is_empty()).collect()
}

/// The blocks of a guide that are fenced as Rust and that a test can run.
fn blocks(guide: &str) -> Vec<&str> {
    let after = guide.split("\n```rust\n").skip(1);
    after.map(|rest| rest.split("\n```\n").next().expect("a block")).collect()
}

#[test]
fn every_rust_block_of_a_guide_stands_in_its_module_word_for_word() {
    for (name, guide, module) in GUIDES {
        let here = lines(module);
        let blocks = blocks(guide);
        assert!(!blocks.is_empty(), "{name} has no Rust: take it off the list");
        for block in blocks {
            let wanted = lines(block);
            assert!(
                here.windows(wanted.len()).any(|window| window == wanted),
                "this block of {name} is not in its module:\n{block}"
            );
        }
    }
}

/// The lines of a module that its guide leaves out of the middle of a function. A guide may show a part of a function,
/// but whoever pastes its blocks in must not miss a line between two of them.
fn left_out<'a>(guide: &str, module: &'a str) -> Vec<&'a str> {
    let here = lines(module);
    let mut is_shown = vec![false; here.len()];
    for block in blocks(guide) {
        let wanted = lines(block);
        for at in 0..(here.len() + 1).saturating_sub(wanted.len()) {
            if here[at..at + wanted.len()] == wanted {
                is_shown[at..at + wanted.len()].fill(true);
            }
        }
    }
    // A function begins at its signature, or at the comment that documents it.
    let begins = |line: &str| {
        let line = line.strip_prefix("pub(super) ").unwrap_or(line);
        ["///", "fn ", "async fn "].iter().any(|start| line.starts_with(start))
    };
    let starts = (0..here.len()).filter(|&at| begins(here[at]));
    let starts: Vec<usize> = starts.chain([here.len()]).collect();
    let functions = starts.windows(2).map(|pair| pair[0]..pair[1]);
    let gaps = functions.flat_map(|function| {
        let first = function.clone().find(|&at| is_shown[at]).unwrap_or(function.end);
        let last = function.clone().rev().find(|&at| is_shown[at]).unwrap_or(first);
        first..last
    });
    gaps.filter(|&at| !is_shown[at]).map(|at| here[at]).collect()
}

#[test]
fn a_guide_leaves_no_line_out_of_the_middle_of_a_function() {
    for (name, guide, module) in GUIDES {
        assert_eq!(left_out(guide, module), Vec::<&str>::new(), "{name} shows what stands around these lines");
    }
    // What stands before the first shown line and after the last one may be left out, and nothing between them.
    let module = "fn one() {\n    let a = 1;\n    if a > 1 {\n        return;\n    }\n    two(a);\n    three();\n}\n";
    let guide = |second: &str| format!("a\n```rust\nlet a = 1;\n```\nb\n```rust\n{second}two(a);\n```\n");
    assert_eq!(left_out(&guide(""), module), ["if a > 1 {", "return;", "}"]);
    assert!(left_out(&guide("if a > 1 {\n    return;\n}\n"), module).is_empty());
}

/// The blocks that would not be reached if they were pasted in below the ones before them: a block with a `return` stood
/// earlier in the guide, this one stands above it in the module, and the paragraph before it does not say "above".
fn out_of_order<'a>(guide: &'a str, module: &str) -> Vec<&'a str> {
    let here = lines(module);
    let mut lowest = 0;
    let mut found = Vec::new();
    let mut before = guide.split("\n```rust\n").next().unwrap_or_default();
    for rest in guide.split("\n```rust\n").skip(1) {
        let (block, after) = rest.split_once("\n```\n").expect("a block");
        // A part of a function, and no whole one: those stand beside each other in any order.
        let is_part = !block.contains("fn ");
        let wanted = lines(block);
        let at = here.windows(wanted.len()).position(|window| window == wanted).unwrap_or(0);
        let says = before.trim_end().rsplit("\n\n").next().unwrap_or_default();
        if is_part && at < lowest && !says.contains("above") {
            found.push(block);
        }
        if is_part && block.contains("return ") {
            lowest = lowest.max(at);
        }
        before = after;
    }
    found
}

#[test]
fn a_block_that_stands_above_an_earlier_one_says_so() {
    for (name, guide, module) in GUIDES {
        assert_eq!(out_of_order(guide, module), Vec::<&str>::new(), "{name}: pasted in this order it is not reached");
    }
    let module = "fn one() {\n    first();\n    if no() {\n        return none();\n    }\n}\n";
    let guide = |says: &str| {
        format!("a\n```rust\nif no() {{\n    return none();\n}}\n```\nb\n\n{says}\n\n```rust\nfirst();\n```\n")
    };
    assert_eq!(out_of_order(&guide("Then:"), module), ["first();"]);
    assert!(out_of_order(&guide("This stands above it:"), module).is_empty());
}

#[test]
fn a_block_that_is_not_in_the_module_is_found() {
    let module = "fn one() {\n    two();\n}\n";
    let has = |block: &str| lines(module).windows(lines(block).len()).any(|window| window == lines(block));
    assert!(has("    two();\n}"));
    assert!(!has("two();\nthree();"));
    assert_eq!(
        blocks("a\n```rust\nlet a = 1;\n```\nb\n```ts\nlet b;\n```\n\n```rust\nlet c;\n\nlet d;\n```\n"),
        ["let a = 1;", "let c;\n\nlet d;"]
    );
}
