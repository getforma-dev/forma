//! The safety check of the `regex` function gives the page's verdict, and upstream's.

use std::collections::HashSet;
use std::fs;
use std::path::Path;

use forma_a2ui::check_pattern;
use serde_json::Value;

fn read(path: &str) -> Value {
    let repository = Path::new(env!("CARGO_MANIFEST_DIR")).join("../..");
    let text = fs::read_to_string(repository.join(path)).expect("the file is in the repository");
    serde_json::from_str(&text).expect("it is JSON")
}

fn fixture() -> Value {
    read("packages/a2ui/tests/fixtures/regex.json")
}

fn rows<'a>(value: &'a Value, name: &str) -> &'a [Value] {
    let list = value[name].as_array().filter(|list| !list.is_empty());
    list.unwrap_or_else(|| panic!("no {name}"))
}

fn text<'a>(row: &'a Value, name: &str) -> &'a str {
    row[name]
        .as_str()
        .unwrap_or_else(|| panic!("no {name} in {row}"))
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

/// The patterns of `scripts/a2ui-regex-patterns.mjs`, made in the same steps.
fn patterns(fixture: &Value) -> Vec<String> {
    let mut list: Vec<String> = Vec::new();
    for row in rows(fixture, "text") {
        list.push(text(row, "pattern").to_owned());
    }
    for rule in rows(fixture, "pairs") {
        for row in rows(rule, "rows") {
            list.extend(["inside", "outside"].map(|name| text(row, name).to_owned()));
        }
    }
    let mut random = Random {
        state: 20_261_224,
        grammar: &fixture["grammar"],
    };
    let mut seen: HashSet<String> = list.iter().cloned().collect();
    let end = list.len() + 25_000;
    while list.len() < end {
        let mut pattern = ["", "^"][random.below(2)].to_owned();
        let depth = random.below(4);
        let odd = random.below(4) == 0;
        random.sequence(depth, odd, &mut pattern);
        if seen.insert(pattern.clone()) {
            list.push(pattern);
        }
    }
    list
}

struct Random<'a> {
    state: u32,
    grammar: &'a Value,
}

impl<'a> Random<'a> {
    /// Xorshift.
    fn below(&mut self, end: usize) -> usize {
        self.state ^= self.state << 13;
        self.state ^= self.state >> 17;
        self.state ^= self.state << 5;
        self.state as usize % end
    }

    fn pick(&mut self, name: &str) -> &'a str {
        let list = rows(self.grammar, name);
        let index = self.below(list.len());
        list[index].as_str().expect("a grammar of texts")
    }

    fn sequence(&mut self, depth: usize, odd: bool, pattern: &mut String) {
        for _ in 0..=self.below(3) {
            if odd && self.below(12) == 0 {
                pattern.push_str(self.pick("odd"));
                continue;
            }
            let kind = self.below(if depth > 0 { 14 } else { 9 });
            match kind {
                0..=7 => pattern.push_str(self.pick("characters")),
                8 => {
                    pattern.push_str(self.pick("anchors"));
                    continue;
                }
                _ => {
                    let open = if kind < 13 { "groups" } else { "lookaheads" };
                    pattern.push_str(self.pick(open));
                    self.sequence(depth - 1, odd, pattern);
                    while self.below(3) == 0 {
                        pattern.push('|');
                        if self.below(8) != 0 {
                            self.sequence(depth - 1, odd, pattern);
                        }
                    }
                    pattern.push(')');
                    if kind == 13 {
                        continue;
                    }
                }
            }
            if self.below(2) == 0 {
                pattern.push_str(self.pick("quantifiers"));
            }
        }
    }
}
