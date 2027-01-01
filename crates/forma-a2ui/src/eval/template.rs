//! The template language of `formatString`: `Hello, ${/user/name}`. `packages/a2ui/src/engine/expression.ts` reads the
//! same parts. Nothing runs here.

use std::collections::HashMap;

use unicode_ident::{is_xid_continue, is_xid_start};

use super::value::{is_longer, is_space, read_number, units};
use super::{Failure, MAX_NESTING, MAX_PARTS, MAX_TEMPLATE};

/// One part of a template: a literal, a binding or a call.
#[derive(Debug, Clone, PartialEq)]
pub enum Part {
    /// `null`.
    Null,
    /// `true` or `false`.
    Bool(bool),
    /// A number.
    Number(f64),
    /// A text, quoted or between the interpolations.
    Text(String),
    /// A data path.
    Path(String),
    /// A function with its named arguments, in the order in which they are resolved.
    Call(String, Vec<(String, Part)>),
}

/// The parts of a template, in order. `\${` is a literal `${`. Its time grows with the length of the template,
/// whatever is in it.
///
/// # Errors
///
/// `RECURSION_LIMIT_EXCEEDED` for a template that is too long, has too many parts or nests too deep, and
/// `EXPRESSION_ERROR` for one that cannot be read.
#[doc(hidden)] // for upstream's cases about the parts
pub fn parse_template(template: &str) -> Result<Vec<Part>, Failure> {
    if is_longer(template, MAX_TEMPLATE) {
        return Err(Failure::limit(format!(
            "A template may have {MAX_TEMPLATE} characters."
        )));
    }
    let mut reader = Reader {
        template,
        rest: template,
    };
    let mut parts = Vec::new();
    let mut literal = String::new();
    while let Some(at) = reader.rest.find("${") {
        let (before, after) = (&reader.rest[..at], &reader.rest[at + 2..]);
        reader.rest = after;
        if let Some(before) = before.strip_suffix('\\') {
            literal.push_str(before);
            literal.push_str("${");
            continue;
        }
        literal.push_str(before);
        add(&mut parts, Part::Text(std::mem::take(&mut literal)))?;
        let part = reader.interpolation(1)?;
        add(&mut parts, part)?;
    }
    literal.push_str(reader.rest);
    add(&mut parts, Part::Text(literal))?;
    Ok(parts)
}

fn add(parts: &mut Vec<Part>, part: Part) -> Result<(), Failure> {
    if part == Part::Null || matches!(&part, Part::Text(text) if text.is_empty()) {
        return Ok(());
    }
    parts.push(part);
    if parts.len() > MAX_PARTS {
        return Err(Failure::limit(format!(
            "A template may have {MAX_PARTS} parts."
        )));
    }
    Ok(())
}

struct Reader<'t> {
    template: &'t str,
    rest: &'t str,
}

impl<'t> Reader<'t> {
    fn failure(&self, problem: &str) -> Failure {
        let read = self.template.len() - self.rest.len();
        let at = units(&self.template[..read]);
        Failure::expression(format!("{problem} at character {at} of a template."))
    }

    /// What stands here is not what has to.
    fn unexpected(&self) -> Failure {
        self.failure(if self.rest.is_empty() {
            "Unclosed interpolation"
        } else {
            "Unexpected characters"
        })
    }

    fn skip_space(&mut self) {
        self.rest = self.rest.trim_start_matches(is_space);
    }

    /// Whether `character` comes next, after any space. Then it is behind us.
    fn skip(&mut self, character: char) -> bool {
        self.skip_space();
        let rest = self.rest.strip_prefix(character);
        self.rest = rest.unwrap_or(self.rest);
        rest.is_some()
    }

    /// The next `length` bytes, which are then behind us.
    fn take(&mut self, length: usize) -> &'t str {
        let (taken, rest) = self.rest.split_at(length);
        self.rest = rest;
        taken
    }

    /// The characters from here on that `takes` agrees to.
    fn take_while(&mut self, takes: impl Fn(char) -> bool) -> &'t str {
        let end = self.rest.find(|character| !takes(character));
        self.take(end.unwrap_or(self.rest.len()))
    }

    /// What stands after `${`, up to its `}`. `level` counts the interpolations and the calls around it, and itself.
    fn interpolation(&mut self, level: usize) -> Result<Part, Failure> {
        check_level(level)?;
        let part = self.expression(level)?;
        if self.skip('}') {
            Ok(part)
        } else {
            Err(self.unexpected())
        }
    }

    fn expression(&mut self, level: usize) -> Result<Part, Failure> {
        self.skip_space();
        if let Some(rest) = self.rest.strip_prefix("${") {
            self.rest = rest;
            return self.interpolation(level + 1);
        }
        if let Some(text) = self.quoted() {
            return Ok(Part::Text(text));
        }
        if let Some(length) = numeric(self.rest) {
            let number = read_number(self.take(length));
            if number.is_nan() {
                return Err(self.failure("Invalid number literal"));
            }
            if number.is_infinite() {
                return Err(self.failure("Number literal out of range"));
            }
            // -0 is 0.
            return Ok(Part::Number(number + 0.0));
        }
        let word = self.take_while(|character| {
            is_xid_continue(character) || matches!(character, '@' | '~' | '/' | '.' | '-')
        });
        if word.is_empty() {
            return Err(self.unexpected());
        }
        if self.skip('(') {
            return self.call(word, level);
        }
        Ok(match word {
            "true" => Part::Bool(true),
            "false" => Part::Bool(false),
            "null" => Part::Null,
            path => Part::Path(path.to_owned()),
        })
    }

    /// The text between two quotes. `None` when none begins here, or it does not end.
    fn quoted(&mut self) -> Option<String> {
        let quote = self
            .rest
            .chars()
            .next()
            .filter(|one| matches!(one, '\'' | '"'))?;
        let mut text = String::new();
        let mut characters = self.rest.char_indices().skip(1);
        loop {
            match characters.next()? {
                (at, end) if end == quote => {
                    self.rest = &self.rest[at + 1..];
                    return Some(text);
                }
                (_, '\\') => text.push(match characters.next()?.1 {
                    'n' => '\n',
                    'r' => '\r',
                    't' => '\t',
                    other => other,
                }),
                (_, other) => text.push(other),
            }
        }
    }

    fn call(&mut self, name: &str, level: usize) -> Result<Part, Failure> {
        check_level(level)?;
        if !is_name(name.strip_prefix('@').unwrap_or(name)) {
            return Err(self.failure("Invalid function name"));
        }
        let mut arguments: Vec<(String, Part)> = Vec::new();
        let mut places: HashMap<&str, usize> = HashMap::new();
        while !self.skip(')') {
            let begins = self.rest.starts_with(is_name_start);
            let argument = self.take_while(|character| begins && is_xid_continue(character));
            if argument.is_empty() && self.rest.starts_with(':') {
                return Err(self.failure("Expected argument name before ':'"));
            }
            if argument.is_empty() || !self.skip(':') {
                return Err(self.failure("Expected ':' after argument name"));
            }
            let value = self.expression(level + 1)?;
            // Of two with one name the last counts, in the place of the first.
            let place = *places.entry(argument).or_insert(arguments.len());
            match arguments.get_mut(place) {
                Some((_, known)) => *known = value,
                None => arguments.push((argument.to_owned(), value)),
            }
            if self.skip(',') {
                continue;
            }
            if self.skip(')') {
                break;
            }
            return Err(self.failure("Expected ',' or ')' after function arguments"));
        }
        Ok(Part::Call(name.to_owned(), arguments))
    }
}

fn check_level(level: usize) -> Result<(), Failure> {
    if level > MAX_NESTING {
        return Err(Failure::limit(format!(
            "Max recursion depth reached: a template may nest {MAX_NESTING} levels."
        )));
    }
    Ok(())
}

fn is_name_start(character: char) -> bool {
    character == '_' || is_xid_start(character)
}

/// A Unicode identifier (UAX #31).
pub(super) fn is_name(text: &str) -> bool {
    text.starts_with(is_name_start) && text.chars().all(is_xid_continue)
}

/// The length of what begins here like a number: `/[+-]?\.?\d[\d.]*(?:e[+-]?\d*)?/i`.
fn numeric(text: &str) -> Option<usize> {
    let bytes = text.as_bytes();
    let is = |at: usize, wanted: &[u8]| bytes.get(at).is_some_and(|byte| wanted.contains(byte));
    let is_digit = |at: usize| bytes.get(at).is_some_and(u8::is_ascii_digit);
    let mut at = usize::from(is(0, b"+-"));
    at += usize::from(is(at, b"."));
    if !is_digit(at) {
        return None;
    }
    while is_digit(at) || is(at, b".") {
        at += 1;
    }
    if is(at, b"eE") {
        at += 1;
        at += usize::from(is(at, b"+-"));
        while is_digit(at) {
            at += 1;
        }
    }
    Some(at)
}
