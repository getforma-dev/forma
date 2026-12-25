//! A resolved value, and the text, the truth and the number of any value: `packages/a2ui/src/engine/coerce.ts`.
//!
//! JavaScript has one kind of number, a double, and counts a text in units of UTF-16. So does this module.

use std::borrow::Cow;

use serde_json::{Map, Value};

/// `null`, for a binding that stands for nothing.
pub(super) const NULL: &Value = &Value::Null;

/// What a value of a component stands for. Whatever comes from the message or the data is borrowed: each row of a
/// template may read the same large list.
#[derive(Debug, Clone)]
#[non_exhaustive]
pub enum Resolved<'a> {
    /// A path that leads nowhere. JavaScript's `undefined`.
    Nothing,
    /// A value of the message or of the data, as it stands there.
    Json(&'a Value),
    /// What a function made: a text, a number, a boolean or the result of a check.
    Made(Value),
    /// A list, each entry resolved.
    List(Vec<Resolved<'a>>),
    /// An object, each member resolved, in the order in which JavaScript reads them.
    Object(Vec<(&'a str, Resolved<'a>)>),
}

impl Resolved<'_> {
    pub(super) fn view(&self) -> View<'_> {
        match self {
            Self::Nothing => View::Nothing,
            Self::Json(value) => View::Json(value),
            Self::Made(value) => View::Json(value),
            Self::List(items) => View::List(items),
            Self::Object(members) => View::Object(members),
        }
    }

    /// The text of the value: nothing for `null`, JavaScript's own text for a number, and compact JSON for an object or a
    /// list, with its members in JavaScript's order.
    #[must_use]
    pub fn to_text(&self) -> Cow<'_, str> {
        self.view().text()
    }

    /// The truth of the value. A check result counts as its `valid`, and of the texts only "true" is true.
    #[must_use]
    pub fn to_boolean(&self) -> bool {
        self.view().truth()
    }

    /// The member of an object with that name, or nothing. Of two with one name the last counts.
    #[cfg(feature = "ssr")]
    pub(crate) fn member(&self, name: &str) -> Self {
        match self {
            Self::Json(Value::Object(members)) => {
                members.get(name).map_or(Self::Nothing, Self::Json)
            }
            Self::Made(Value::Object(members)) => {
                members.get(name).cloned().map_or(Self::Nothing, Self::Made)
            }
            Self::Object(members) => {
                let mut members = members.iter().rev();
                let found = members.find(|(known, _)| *known == name);
                found.map_or(Self::Nothing, |(_, member)| member.clone())
            }
            _ => Self::Nothing,
        }
    }

    /// Whether it is an object, and no list.
    #[cfg(feature = "ssr")]
    pub(crate) fn is_object(&self) -> bool {
        self.view().is_object()
    }

    /// A copy as JSON. In an object what is nothing is left out, and in a list it is `null`, as `JSON.stringify` has it.
    #[must_use]
    pub fn to_json(&self) -> Value {
        match self {
            Self::Nothing => Value::Null,
            Self::Json(value) => (*value).clone(),
            Self::Made(value) => value.clone(),
            Self::List(items) => items.iter().map(Self::to_json).collect(),
            Self::Object(members) => {
                let there = members
                    .iter()
                    .filter(|(_, member)| !matches!(member, Self::Nothing));
                let members = there.map(|(name, member)| ((*name).to_owned(), member.to_json()));
                Value::Object(members.collect())
            }
        }
    }
}

/// A resolved value to look at.
#[derive(Clone, Copy)]
pub(super) enum View<'r> {
    Nothing,
    Json(&'r Value),
    List(&'r [Resolved<'r>]),
    Object(&'r [(&'r str, Resolved<'r>)]),
}

impl<'r> View<'r> {
    /// A copy as JSON, as [`Resolved::to_json`] makes it.
    pub(super) fn to_json(self) -> Value {
        match self {
            Self::Nothing => Value::Null,
            Self::Json(value) => value.clone(),
            Self::List(items) => items.iter().map(Resolved::to_json).collect(),
            Self::Object(members) => {
                let there = members
                    .iter()
                    .filter(|(_, member)| !matches!(member, Resolved::Nothing));
                let members = there.map(|(name, member)| ((*name).to_owned(), member.to_json()));
                Value::Object(members.collect())
            }
        }
    }

    pub(super) fn is_absent(self) -> bool {
        matches!(self, Self::Nothing | Self::Json(Value::Null))
    }

    /// A list, an object or `null`: what `typeof` calls an object.
    pub(super) fn is_object_type(self) -> bool {
        match self {
            Self::Nothing => false,
            Self::Json(value) => {
                !matches!(value, Value::Bool(_) | Value::Number(_) | Value::String(_))
            }
            Self::List(_) | Self::Object(_) => true,
        }
    }

    pub(super) fn as_str(self) -> Option<&'r str> {
        match self {
            Self::Json(Value::String(text)) => Some(text),
            _ => None,
        }
    }

    /// How many entries a list has.
    pub(super) fn length(self) -> Option<usize> {
        match self {
            Self::Json(Value::Array(items)) => Some(items.len()),
            Self::List(items) => Some(items.len()),
            _ => None,
        }
    }

    pub(super) fn entry(self, index: usize) -> Self {
        match self {
            Self::Json(Value::Array(items)) => items.get(index).map_or(Self::Nothing, Self::Json),
            Self::List(items) => items.get(index).map_or(Self::Nothing, Resolved::view),
            _ => Self::Nothing,
        }
    }

    pub(super) fn is_object(self) -> bool {
        matches!(self, Self::Json(Value::Object(_)) | Self::Object(_))
    }

    /// How many members an object has.
    pub(super) fn size(self) -> usize {
        match self {
            Self::Json(Value::Object(members)) => members.len(),
            Self::Object(members) => members.len(),
            _ => 0,
        }
    }

    pub(super) fn member(self, name: &str) -> Self {
        match self {
            Self::Json(Value::Object(members)) => {
                members.get(name).map_or(Self::Nothing, Self::Json)
            }
            Self::Object(members) => {
                // Of two with one name the last counts.
                let mut members = members.iter().rev();
                let found = members.find(|(known, _)| *known == name);
                found.map_or(Self::Nothing, |(_, member)| member.view())
            }
            _ => Self::Nothing,
        }
    }

    /// Nothing for `null`, JavaScript's own text for a number, and compact JSON for an object or a list.
    pub(super) fn text(self) -> Cow<'r, str> {
        match self {
            Self::Nothing | Self::Json(Value::Null) => Cow::Borrowed(""),
            Self::Json(Value::String(text)) => Cow::Borrowed(text),
            Self::Json(Value::Bool(value)) => Cow::Borrowed(if *value { "true" } else { "false" }),
            Self::Json(Value::Number(number)) => Cow::Owned(number_text(double(number))),
            _ => {
                let mut json = String::new();
                self.write(&mut json);
                Cow::Owned(json)
            }
        }
    }

    /// A check result counts as its `valid`, and of the texts only "true" is true.
    pub(super) fn truth(self) -> bool {
        match self {
            Self::Json(Value::Bool(value)) => *value,
            Self::Json(Value::Number(number)) => double(number) != 0.0,
            Self::Json(Value::String(text)) => text.eq_ignore_ascii_case("true"),
            _ => matches!(self.member("valid"), Self::Json(Value::Bool(true))),
        }
    }

    /// A number, or a text that is a decimal number. Anything else is NaN.
    pub(super) fn number(self) -> f64 {
        let number = match self {
            Self::Json(Value::Number(number)) => double(number),
            Self::Json(Value::String(text)) => read_number(text.trim_matches(is_space)),
            _ => f64::NAN,
        };
        if number.is_finite() {
            number
        } else {
            f64::NAN
        }
    }

    /// `JSON.stringify`.
    fn write(self, json: &mut String) {
        fn list(json: &mut String, items: impl Iterator<Item = impl FnOnce(&mut String)>) {
            json.push('[');
            for (index, write) in items.enumerate() {
                if index > 0 {
                    json.push(',');
                }
                write(json);
            }
            json.push(']');
        }
        fn object<'v>(json: &mut String, members: impl Iterator<Item = (&'v str, View<'v>)>) {
            json.push('{');
            let there = members.filter(|(_, member)| !matches!(member, View::Nothing));
            for (index, (name, member)) in there.enumerate() {
                if index > 0 {
                    json.push(',');
                }
                write_text(json, name);
                json.push(':');
                member.write(json);
            }
            json.push('}');
        }
        match self {
            Self::Nothing | Self::Json(Value::Null) => json.push_str("null"),
            Self::Json(Value::Bool(value)) => json.push_str(if *value { "true" } else { "false" }),
            Self::Json(Value::Number(number)) => json.push_str(&number_text(double(number))),
            Self::Json(Value::String(text)) => write_text(json, text),
            Self::Json(Value::Array(items)) => list(
                json,
                items
                    .iter()
                    .map(|item| |json: &mut String| Self::Json(item).write(json)),
            ),
            Self::List(items) => list(
                json,
                items
                    .iter()
                    .map(|item| |json: &mut String| item.view().write(json)),
            ),
            Self::Json(Value::Object(members)) => {
                let members = in_order(members).into_iter();
                object(
                    json,
                    members.map(|(name, member)| (name, Self::Json(member))),
                );
            }
            Self::Object(members) => {
                object(
                    json,
                    members.iter().map(|(name, member)| (*name, member.view())),
                );
            }
        }
    }
}

/// JSON escapes the same characters in both languages: `"`, `\` and what is below U+0020.
fn write_text(json: &mut String, text: &str) {
    json.push('"');
    for character in text.chars() {
        match character {
            '"' => json.push_str("\\\""),
            '\\' => json.push_str("\\\\"),
            '\n' => json.push_str("\\n"),
            '\r' => json.push_str("\\r"),
            '\t' => json.push_str("\\t"),
            '\u{8}' => json.push_str("\\b"),
            '\u{c}' => json.push_str("\\f"),
            '\0'..='\u{1f}' => json.push_str(&format!("\\u{:04x}", u32::from(character))),
            _ => json.push(character),
        }
    }
    json.push('"');
}

/// The members of an object in JavaScript's order: names that are list indexes first, ascending, then the others as
/// they came.
pub(super) fn in_order(members: &Map<String, Value>) -> Vec<(&str, &Value)> {
    let mut members: Vec<(&str, &Value)> = members
        .iter()
        .map(|(name, member)| (name.as_str(), member))
        .collect();
    if members.iter().any(|(name, _)| list_index(name).is_some()) {
        members.sort_by_key(|(name, _)| list_index(name).unwrap_or(u32::MAX));
    }
    members
}

/// An "array index" of ECMA-262: a whole number below 2^32 - 1, as JavaScript writes it.
fn list_index(name: &str) -> Option<u32> {
    let written =
        name.bytes().all(|byte| byte.is_ascii_digit()) && (name == "0" || !name.starts_with('0'));
    let index = written.then(|| name.parse().ok()).flatten();
    index.filter(|index| *index != u32::MAX)
}

/// Every number of JavaScript is a double. A whole number past 2^53 becomes the nearest one.
pub(super) fn double(number: &serde_json::Number) -> f64 {
    number.as_f64().unwrap_or(f64::NAN)
}

/// `Number::toString`.
fn number_text(number: f64) -> String {
    ryu_js::Buffer::new().format(number).to_owned()
}

/// A double as JSON. A whole one is written without a fraction.
pub(super) fn json_number(number: f64) -> Value {
    /// 2^53. Up to here each whole number is a double of its own.
    const SAFE: f64 = 9_007_199_254_740_992.0;
    let whole = number.fract() == 0.0 && number.abs() <= SAFE;
    if whole && !(number == 0.0 && number.is_sign_negative()) {
        #[allow(clippy::cast_possible_truncation)] // it is whole and within 2^53
        return Value::from(number as i64);
    }
    Value::from(number)
}

/// `/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i`, and the number it stands for. NaN for any other text.
pub(super) fn read_number(text: &str) -> f64 {
    let unsigned = text.strip_prefix(['+', '-']).unwrap_or(text);
    let (digits, exponent) = match unsigned.split_once(['e', 'E']) {
        Some((digits, exponent)) => {
            let exponent = exponent.strip_prefix(['+', '-']).unwrap_or(exponent);
            (digits, Some(exponent))
        }
        None => (unsigned, None),
    };
    let (whole, fraction) = digits.split_once('.').unwrap_or((digits, ""));
    let are_digits = |text: &str| text.bytes().all(|byte| byte.is_ascii_digit());
    let is_number = are_digits(whole)
        && are_digits(fraction)
        && !(whole.is_empty() && fraction.is_empty())
        && exponent.is_none_or(|exponent| !exponent.is_empty() && are_digits(exponent));
    if is_number {
        text.parse().unwrap_or(f64::NAN)
    } else {
        f64::NAN
    }
}

/// `\s` of ECMA-262, which `trim` takes away too. Rust's `is_whitespace` is another set.
pub(crate) fn is_space(character: char) -> bool {
    crate::regex::is_space(character)
}

/// The length of a text in JavaScript: a character past U+FFFF counts two.
pub(crate) fn units(text: &str) -> usize {
    units_up_to(text, usize::MAX)
}

/// Whether a text is longer than `most` units, without reading much more of it than that.
pub(super) fn is_longer(text: &str, most: usize) -> bool {
    // A unit is at most three bytes, and at least one.
    text.len() > most && (text.len() / 3 > most || units_up_to(text, most) > most)
}

/// The length, or one past `most` that is short of it.
fn units_up_to(text: &str, most: usize) -> usize {
    // What goes on a character is no unit, and four bytes are two. So many of them fit in a byte, which is fast to add.
    let units_of = |bytes: &[u8]| {
        let unit = |byte: &u8| u8::from(*byte & 0xc0 != 0x80) + u8::from(*byte >= 0xf0);
        usize::from(bytes.iter().map(unit).sum::<u8>())
    };
    let mut units = 0;
    for bytes in text.as_bytes().chunks(127) {
        units += units_of(bytes);
        if units > most {
            break;
        }
    }
    units
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn text(value: &Value) -> String {
        View::Json(value).text().into_owned()
    }

    #[test]
    fn a_number_is_written_as_javascript_writes_it() {
        for (number, written) in [
            (0.0, "0"),
            (-0.0, "0"),
            (1e21, "1e+21"),
            (123_456_789_012_345_680_000.0, "123456789012345680000"),
            (1e-7, "1e-7"),
            (0.000_001, "0.000001"),
            (0.1 + 0.2, "0.30000000000000004"),
            (5e-324, "5e-324"),
            (f64::MAX, "1.7976931348623157e+308"),
        ] {
            assert_eq!(text(&Value::from(number)), written);
        }
        // Past 2^53 a whole number is the nearest double.
        assert_eq!(
            text(&json!(12_345_678_901_234_567_890_u64)),
            "12345678901234567000"
        );
        assert_eq!(text(&json!(i64::MIN)), "-9223372036854776000");
    }

    #[test]
    fn whole_numbers_come_first_among_the_names_of_an_object() {
        let object =
            json!({ "b": 1, "10": 2, "9": 3, "01": 4, "4294967295": 5, "4294967294": 6, "-1": 7 });
        let names: Vec<&str> = in_order(object.as_object().expect("an object"))
            .into_iter()
            .map(|(name, _)| name)
            .collect();
        assert_eq!(names[..3], ["9", "10", "4294967294"]);
        assert_eq!(names.len(), 7);
    }

    #[test]
    fn a_length_is_in_units_of_utf_16() {
        for sample in ["", "abc", "é", "漢字", "a😀b", "\u{1f468}\u{200d}\u{1f469}"] {
            let length = sample.encode_utf16().count();
            assert_eq!(units(sample), length, "{sample}");
            assert!(!is_longer(sample, length), "{sample}");
            assert!(length == 0 || is_longer(sample, length - 1), "{sample}");
        }
    }

    #[test]
    fn a_text_is_a_number_by_the_grammar_of_the_page() {
        for (text, number) in [("1", 1.0), ("+.5", 0.5), ("5.", 5.0), ("-1.5E+2", -150.0)] {
            assert_eq!(read_number(text).to_bits(), f64::to_bits(number), "{text}");
        }
        for text in [
            "", ".", "+", "1e", "e5", "0x10", "inf", "NaN", "1_0", "1.2.3", "+-1", " 1",
        ] {
            assert!(read_number(text).is_nan(), "{text}");
        }
    }
}
