//! Random expressions, and random values against the patterns of `scripts/a2ui-regex-patterns.mjs`. What the page
//! answered is recorded beside the grammar. `packages/a2ui/tests/functions/corpus.ts` makes the same ones, step by step.

use forma_a2ui::eval::{try_resolve_dynamic, Budget, Evaluation, Resolved};
use forma_a2ui::Scope;
use serde_json::{json, Value};

use crate::{answer, json_of, read, Corpus, BASIC};

#[path = "../support/patterns.rs"]
mod patterns;

const FOLDER: &str = "spec/agent-ui/corpus/expressions";

/// Xorshift, on 32 bits.
struct Random(u32);

impl Random {
    fn new(seed: &Value) -> Self {
        let seed = seed.as_u64().expect("a seed");
        Self(seed.try_into().expect("of 32 bits"))
    }

    fn pick<'l, T>(&mut self, list: &'l [T]) -> &'l T {
        &list[self.below(list.len())]
    }

    fn below(&mut self, end: usize) -> usize {
        self.0 ^= self.0 << 13;
        self.0 ^= self.0 >> 17;
        self.0 ^= self.0 << 5;
        self.0 as usize % end
    }
}

/// Splits a rule at its first `<name>`.
fn first_name(rule: &str) -> Option<(&str, &str, &str)> {
    let mut from = 0;
    loop {
        let start = from + rule[from..].find('<')?;
        let end = start + rule[start..].find('>')?;
        let name = &rule[start + 1..end];
        if !name.is_empty() && name.bytes().all(|byte| byte.is_ascii_lowercase()) {
            return Some((&rule[..start], name, &rule[end + 1..]));
        }
        from = start + 1;
    }
}

fn write(grammar: &Value, name: &str, level: i64, random: &mut Random, into: &mut String) {
    let all: Vec<&str> = grammar["rules"][name]
        .as_array()
        .unwrap_or_else(|| panic!("no rule {name}"))
        .iter()
        .map(|rule| rule.as_str().expect("a text"))
        .collect();
    let mut list = all.clone();
    list.retain(|rule| level <= 0 && first_name(rule).is_none());
    let mut rest = *random.pick(if list.is_empty() { &all } else { &list });
    while let Some((before, name, after)) = first_name(rest) {
        into.push_str(before);
        write(grammar, name, level - 1, random, into);
        rest = after;
    }
    into.push_str(rest);
}

#[test]
fn random_expressions_give_the_recorded_answers_of_the_page_at_the_same_cost() {
    let corpus = Corpus::read();
    let grammar = json_of(&format!("{FOLDER}/grammar.json"));
    let recorded = read(&format!("{FOLDER}/answers.txt"));
    let (made, lines): (Vec<&str>, Vec<&str>) =
        recorded.lines().partition(|line| line.starts_with("# "));
    assert!(lines.len() > 20_000);
    assert_eq!(json!(lines.len()), grammar["count"]);

    let mut random = Random::new(&grammar["seed"]);
    let mut wrong = Vec::new();
    for (index, line) in lines.iter().enumerate() {
        let scopes = grammar["scopes"].as_array().expect("scopes");
        let place = random.pick(scopes);
        let mut text = String::new();
        let start = grammar["start"].as_str().expect("a name");
        let levels = grammar["levels"].as_i64().expect("a number");
        write(&grammar, start, levels, &mut random, &mut text);
        if index % 1000 == 0 {
            assert_eq!(
                format!("# {text}"),
                made[index / 1000],
                "expression {index}"
            );
        }
        let value: Value =
            serde_json::from_str(&text).unwrap_or_else(|error| panic!("{text}: {error}"));
        let budget = Budget::new();
        let result = try_resolve_dynamic(
            &value,
            &Evaluation {
                data: &corpus.cases["data"],
                catalogs: Scope::new(&corpus.catalogs, Some(BASIC)),
                path: place[0].as_str().expect("a path"),
                index: place[1].as_u64().map(|index| index as usize),
                budget: &budget,
            },
        );
        let (input, values) = budget.used();
        let got = format!("{} {input} {values}", answer(&result));
        if got != *line {
            wrong.push(format!("{index}: {text}\n  page: {line}\n  here: {got}"));
        }
    }
    let count = wrong.len();
    wrong.truncate(12);
    assert!(wrong.is_empty(), "{count} differ:\n{}", wrong.join("\n"));
}

#[test]
fn random_values_match_random_patterns_as_they_do_in_the_page() {
    const LETTERS: [&str; 18] = [
        "a",
        "a",
        "b",
        "c",
        "foo",
        "😀",
        "1",
        " ",
        "\n",
        "é",
        "A",
        "_",
        ".",
        "ſ",
        "\u{2028}",
        "\0",
        "aaaaaaaaaaaaaaaaa",
        "abcdefghijklmnop",
    ];
    let corpus = Corpus::read();
    let grammar = json_of(&format!("{FOLDER}/grammar.json"));
    let recorded = read(&format!("{FOLDER}/matches.txt"));
    let (answers, work) = recorded.split_once('\n').expect("two lines");
    let work: Vec<f64> = work
        .split_whitespace()
        .map(|work| work.parse().expect("a number"))
        .collect();
    let patterns = patterns::patterns(&json_of("packages/a2ui/tests/fixtures/regex.json"));
    assert_eq!(patterns.len(), answers.len());
    assert!(patterns.len() > 25_000);

    let mut random = Random::new(&grammar["seed"]);
    let mut wrong = Vec::new();
    let mut took = vec![0.0; work.len()];
    for (index, (pattern, wanted)) in patterns.iter().zip(answers.chars()).enumerate() {
        let parts = random.below(8);
        let text: String = (0..parts).map(|_| *random.pick(&LETTERS)).collect();
        let call = json!({ "@call": "regex", "args": { "value": text, "pattern": pattern } });
        let budget = Budget::new();
        let result = try_resolve_dynamic(&call, &corpus.evaluation(&Value::Null, &budget));
        let got = match result.as_ref().map(Resolved::to_json) {
            Ok(value) if value == json!({ "valid": true }) => 'y',
            Ok(value) if value == json!({ "valid": false }) => 'n',
            _ => '.',
        };
        if got != '.' {
            // Without the call, its two arguments, and what it takes to read the pattern: 50, and 16 of work for a unit.
            let (_, values) = budget.used();
            let units = pattern.encode_utf16().count() as f64;
            took[index / 1000] += (values - 53.0) * 12.8 - units * 16.0;
        }
        if got != wanted {
            wrong.push(format!(
                "{pattern:?} on {text:?}: {got}, and {wanted} in the page"
            ));
        }
    }
    let count = wrong.len();
    wrong.truncate(12);
    assert!(wrong.is_empty(), "{count} differ:\n{}", wrong.join("\n"));
    for (took, wanted) in took.iter().zip(&work) {
        assert!(
            (took - wanted).abs() < 1e-6,
            "{took} of work, and {wanted} in the page"
        );
    }
}
