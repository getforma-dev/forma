//! The safety check of the `regex` function gives the page's verdict, and upstream's.

use std::fs;
use std::path::Path;

use forma_a2ui::check_pattern;
use serde_json::Value;

#[path = "support/patterns.rs"]
mod patterns;
use patterns::{patterns, rows, text};

fn read(path: &str) -> Value {
    let repository = Path::new(env!("CARGO_MANIFEST_DIR")).join("../..");
    let text = fs::read_to_string(repository.join(path)).expect("the file is in the repository");
    serde_json::from_str(&text).expect("it is JSON")
}

fn fixture() -> Value {
    read("packages/a2ui/tests/fixtures/regex.json")
}

/// The standard's word for the reason, or `None` for a pattern that a page runs.
fn refusal(pattern: &str) -> Option<&'static str> {
    check_pattern(pattern)
        .err()
        .map(forma_a2ui::PatternRefusal::word)
}

#[test]
fn a_pattern_of_the_standards_text_gets_the_answer_of_the_text() {
    for row in rows(&fixture(), "text") {
        let pattern = text(row, "pattern");
        assert_eq!(refusal(pattern), row["refused"].as_str(), "{pattern}");
    }
}

#[test]
fn a_pattern_just_inside_a_rule_passes_and_one_just_outside_is_refused() {
    for rule in rows(&fixture(), "pairs") {
        for row in rows(rule, "rows") {
            let (inside, outside) = (text(row, "inside"), text(row, "outside"));
            assert_eq!(refusal(inside), None, "{}: {inside}", rule["rule"]);
            let refused = Some(text(row, "refused"));
            assert_eq!(refusal(outside), refused, "{}: {outside}", rule["rule"]);
        }
    }
}

#[test]
fn every_answer_that_is_not_upstreams_is_one_that_the_text_decides() {
    let fixture = fixture();
    let allowed = rows(&fixture, "allowed");
    for row in allowed {
        assert_eq!(refusal(text(row, "pattern")), None, "{row}");
    }
    let recorded = read("spec/agent-ui/corpus/validation/upstream-verdicts.json");
    let answers = text(&recorded, "regex").as_bytes();
    let patterns = patterns(&fixture);
    assert_eq!(patterns.len(), answers.len());
    assert!(patterns.len() > 25_000);

    let mut other = 0;
    for (pattern, upstream) in patterns.iter().zip(answers) {
        let ours = match refusal(pattern) {
            None => b'.',
            Some("PATTERN_TOO_LONG") => b'l',
            Some("UNSUPPORTED_SYNTAX") => b'u',
            Some("NESTED_QUANTIFIER") => b'n',
            Some("OVERLAPPING_ALTERNATION") => b'o',
            Some(_) => b'a',
        };
        if ours == *upstream {
            continue;
        }
        other += 1;
        let syntax = *upstream == b'u'
            && allowed
                .iter()
                .any(|row| pattern.contains(text(row, "pattern")));
        // Both refuse it. Upstream's word is about a choice that is repeated zero times.
        let never = (ours, *upstream) == (b'n', b'o') && pattern.contains("{0}");
        let (ours, upstream) = (char::from(ours), char::from(*upstream));
        assert!(
            syntax || never,
            "{pattern}: {ours} here, {upstream} upstream"
        );
    }
    assert!(other < 1_000, "{other} other answers");
}
