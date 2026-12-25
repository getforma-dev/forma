//! The random patterns that the page and this crate both judge and match.

use std::collections::HashSet;

use serde_json::Value;

pub(crate) fn rows<'a>(value: &'a Value, name: &str) -> &'a [Value] {
    let list = value[name].as_array().filter(|list| !list.is_empty());
    list.unwrap_or_else(|| panic!("no {name}"))
}

pub(crate) fn text<'a>(row: &'a Value, name: &str) -> &'a str {
    row[name]
        .as_str()
        .unwrap_or_else(|| panic!("no {name} in {row}"))
}

/// The patterns of `scripts/a2ui-regex-patterns.mjs`, made in the same steps.
pub(crate) fn patterns(fixture: &Value) -> Vec<String> {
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
