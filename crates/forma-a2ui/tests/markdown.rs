//! The reader of Markdown, held to the page's: `spec/agent-ui/corpus/markdown/drawn.json` is what the page makes of
//! each text, recorded by `packages/a2ui/tests/basic/markdown-corpus.test.ts`. What a server writes for a text in
//! its place is held to the same file in `tests/ssr/text.rs`.

use std::path::PathBuf;
use std::time::Instant;

use forma_a2ui::markdown_tree;
use serde_json::{json, Value};

fn corpus() -> Vec<Value> {
    let path = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .join("../../spec/agent-ui/corpus/markdown/drawn.json");
    let text = std::fs::read_to_string(&path).unwrap_or_else(|error| panic!("{path:?}: {error}"));
    let file: Value = serde_json::from_str(&text).expect("the corpus is JSON");
    file["cases"].as_array().expect("cases").clone()
}

#[test]
fn every_text_of_the_corpus_has_the_tree_that_the_page_reads() {
    let cases = corpus();
    assert!(cases.len() > 150);
    let mut wrong = Vec::new();
    for case in &cases {
        let text = case["text"].as_str().expect("a text");
        let tree = markdown_tree(text);
        if tree != case["tree"] {
            wrong.push(format!(
                "{text:?}\n  page:   {}\n  server: {tree}",
                case["tree"]
            ));
        }
    }
    assert!(
        wrong.is_empty(),
        "{} of {} differ:\n{}",
        wrong.len(),
        cases.len(),
        wrong.join("\n")
    );
}

#[test]
fn the_corpus_has_what_this_test_is_for() {
    let cases = corpus();
    let has = |part: &str| {
        cases
            .iter()
            .any(|case| case["tree"].to_string().contains(part))
    };
    for tag in [
        "p", "h1", "h6", "ul", "ol", "li", "pre", "code", "em", "strong",
    ] {
        assert!(has(&format!(r#""tag":"{tag}""#)), "{tag}");
    }
    assert!(has(r#""start":3"#) && has(r#""start":0"#));
    // A text that is no tree at all, and one that the reader leaves as it is.
    assert!(cases.iter().any(|case| case["tree"] == json!([])));
    assert!(cases
        .iter()
        .any(|case| case["tree"] == json!([{ "tag": "p", "nodes": [case["text"]] }])));
}

/// What `packages/a2ui/tests/basic/markdown.test.ts` gives its reader, with the same bound on each.
#[test]
fn a_text_without_measure_is_read_in_a_time_that_is_in_proportion() {
    let many = |part: &str, length: usize| part.repeat(length / part.len());
    let ticks: Vec<String> = (1..=440).map(|length| "`".repeat(length)).collect();
    let texts = [
        many("*", 100_000),
        many("*a ", 100_000),
        many("**a ", 100_000),
        many("a* ", 100_000),
        many("*a_b", 100_000),
        many("[", 100_000),
        many("[", 50_000) + &many("a* ", 48_000),
        many("[a](", 100_000),
        many("[a](b \"", 100_000),
        many("[a](b(", 100_000),
        ticks.join(" "),
        format!("#{}", many(" ", 100_000)),
        format!("# {}x", many("#", 100_000)),
        many("- ", 100_000),
        many("\\", 100_000),
        many("\n", 100_000),
        many("\r", 100_000),
        many("1", 100_000),
        format!("`{}x`", many(" ", 100_000)),
        many("```\n", 100_000),
        many("- a\n", 100_000),
        (0..2_000)
            .map(|depth| format!("{}- a\n", " ".repeat(depth * 2 % 50)))
            .collect(),
        many("\u{e9}_a_", 100_000),
        many("\u{1f600}*", 100_000),
    ];
    for text in &texts {
        let start = Instant::now();
        let tree = markdown_tree(text);
        let took = start.elapsed();
        // An unoptimized build on a busy machine. A reader that looks back takes minutes for these.
        assert!(
            took.as_millis() < 2_000,
            "{} ms for {:?}...",
            took.as_millis(),
            text.chars().take(12).collect::<String>()
        );
        assert!(tree.is_array());
    }
}

/// Lists and marks nest eight deep, and what is deeper stands on the last level or is text. No word is lost.
#[test]
fn nothing_nests_deeper_than_its_bound() {
    fn depth(node: &Value) -> usize {
        node["nodes"]
            .as_array()
            .map_or(0, |nodes| 1 + nodes.iter().map(depth).max().unwrap_or(0))
    }
    fn words(node: &Value, into: &mut String) {
        match node.as_str() {
            Some(text) => into.push_str(text),
            None => node["nodes"]
                .as_array()
                .into_iter()
                .flatten()
                .for_each(|inner| words(inner, into)),
        }
    }
    let lists: String = (0..50)
        .map(|index| format!("{}- {index}\n", "  ".repeat(index)))
        .collect();
    let tree = markdown_tree(&lists);
    assert_eq!(depth(&tree[0]), 16);
    let mut all = String::new();
    words(&tree[0], &mut all);
    assert_eq!(
        all,
        (0..50).map(|index| index.to_string()).collect::<String>()
    );

    let marks = format!("{}c{}", "*a **b ".repeat(20), "*".repeat(60));
    let tree = markdown_tree(&marks);
    assert_eq!(depth(&tree[0]), 9);
    let mut all = String::new();
    words(&tree[0], &mut all);
    assert_eq!(all.replace('*', ""), format!("{}c", "a b ".repeat(20)));
}
