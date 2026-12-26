//! A catalog's `pattern`, as ECMA-262 reads it, and what it costs to run.

use std::iter::{successors, Peekable};
use std::str::Chars;

use regex_lite::{Regex, RegexBuilder};

use super::MAX_LISTED;
use crate::catalog::is_identifier;

/// The most memory one compiled pattern may take.
const MAX_BYTES: usize = 256 * 1024;

/// The size up to which a pattern costs one step at each position in a text.
const SMALL: usize = 4 * 1024;

/// What `.` stands for in ECMA-262. The engine's own `.` also takes the last three.
const ANY: &str = "[^\n\r\u{2028}\u{2029}]";

/// A compiled pattern.
#[derive(Debug, Clone)]
pub(crate) struct Pattern {
    regex: Regex,
    /// The memory it may take, in bytes.
    pub(super) size: usize,
    /// What a text that does not match is told.
    pub(super) says: String,
}

impl Pattern {
    /// `None` when ECMA-262 or the engine refuses the pattern, or it is too large.
    pub(crate) fn new(source: &str) -> Option<Self> {
        let read = translate(source)?;
        // The engine does not say how large a pattern became, only whether it is within a limit.
        let mut sizes =
            successors(Some(SMALL), |size| Some(size * 2)).take_while(|size| *size <= MAX_BYTES);
        let (size, regex) = sizes.find_map(|size| {
            let regex = RegexBuilder::new(&read).size_limit(size).build();
            Some((size, regex.ok()?))
        })?;
        Some(Self {
            regex,
            size,
            says: if source.len() <= MAX_LISTED {
                format!("must match {source}")
            } else {
                "must match the pattern its catalog gives".to_owned()
            },
        })
    }

    /// The steps it takes to match a text: the engine may look at every state before the first
    /// byte, and again after each one.
    pub(super) fn cost(&self, text: &str) -> usize {
        (text.len() + 1).saturating_mul(self.size / SMALL)
    }

    pub(crate) fn matches(&self, text: &str) -> bool {
        self.regex.is_match(text)
    }
}

/// The pattern in the engine's syntax. `None` for what the engine would read and `RegExp` with the
/// `u` flag refuses or reads as something else: a page could not run such a catalog.
///
/// What the engine refuses by itself, such as look-around, is left to it.
fn translate(source: &str) -> Option<String> {
    let mut read = String::with_capacity(source.len());
    let mut rest = source.chars().peekable();
    let mut in_class = false;
    // Whether a quantifier may follow: not at a start, and not after an assertion or a quantifier.
    let mut repeats = false;
    while let Some(character) = rest.next() {
        read.push(character);
        match character {
            '\\' => {
                let escaped = rest.next()?;
                read.push(escaped);
                let known = match escaped {
                    '-' => in_class,
                    'b' | 'B' => !in_class,
                    'x' => rest.peek() != Some(&'{'),
                    _ => r"^$\.*+?()[]{}|/dDwWsStnrfvu".contains(escaped),
                };
                if !known {
                    return None;
                }
                if escaped == 'u' && rest.peek() == Some(&'{') {
                    read.push_str(&until('}', &mut rest)?);
                }
                repeats = !matches!(escaped, 'b' | 'B');
            }
            ']' if in_class => (in_class, repeats) = (false, true),
            '[' if in_class => return None,
            _ if in_class => {}
            '[' => {
                read.extend(rest.next_if_eq(&'^'));
                // The engine reads a first `]` as itself, and any number of first dashes.
                if rest.peek() == Some(&']') {
                    return None;
                }
                if let Some(dash) = rest.next_if_eq(&'-') {
                    read.push(dash);
                    if rest.peek() == Some(&'-') {
                        return None;
                    }
                }
                in_class = true;
            }
            '(' => {
                repeats = false;
                if let Some(question) = rest.next_if_eq(&'?') {
                    let kind = rest.next()?;
                    read.extend([question, kind]);
                    if kind == '<' {
                        let name = until('>', &mut rest)?;
                        if !is_identifier(name.trim_end_matches('>')) {
                            return None;
                        }
                        read.push_str(&name);
                    } else if kind != ':' {
                        return None;
                    }
                }
            }
            '|' | '^' | '$' => repeats = false,
            '*' | '+' | '?' | '{' => {
                if !repeats {
                    return None;
                }
                if character == '{' {
                    let count = until('}', &mut rest)?;
                    if count.contains(char::is_whitespace) {
                        return None;
                    }
                    read.push_str(&count);
                }
                read.extend(rest.next_if_eq(&'?'));
                repeats = false;
            }
            ']' | '}' => return None,
            '.' => {
                read.pop();
                read.push_str(ANY);
                repeats = true;
            }
            _ => repeats = true,
        }
    }
    Some(read)
}

/// The rest up to and with `end`, or `None` when it never comes.
fn until(end: char, rest: &mut Peekable<Chars<'_>>) -> Option<String> {
    let mut found = String::new();
    while !found.ends_with(end) {
        found.push(rest.next()?);
    }
    Some(found)
}
