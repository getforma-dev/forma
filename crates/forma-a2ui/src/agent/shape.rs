//! The shape of data: what a model needs to know to bind to it, without a value in it.

use std::collections::{BTreeMap, BTreeSet, HashSet};

use serde_json::Value;

use crate::catalog::is_identifier;

/// How many members of one object are named. An object with more is a map from data to data, and its
/// names are data too.
pub(super) const MAX_MEMBERS: usize = 100;

/// The longest text, in bytes: more than the schema of a large catalog would hide the question.
pub(crate) const MAX_SHAPE: usize = 16_384;

/// A text of the application as a JSON string that stays inside its line, whoever reads it. JSON escapes the ASCII
/// control characters. The others, the two separators of Unicode that end a line, and what turns the direction of
/// the text around it are written as `\u2028` too.
pub(crate) fn quoted(text: &str) -> String {
    one_line(&Value::from(text).to_string())
}

/// JSON text that stays inside its line in the same way: what would end the line or turn it stands in a text of the
/// JSON, where an escape says the same.
pub(crate) fn one_line(json: &str) -> String {
    let mut written = String::new();
    for one in json.chars() {
        let breaks_or_turns = matches!(one, '\u{61c}' | '\u{200e}' | '\u{200f}' | '\u{2028}'..='\u{202e}' | '\u{2066}'..='\u{2069}');
        if breaks_or_turns || one.is_control() {
            written.push_str(&format!("\\u{:04x}", u32::from(one)));
        } else {
            written.push(one);
        }
    }
    written
}

/// Writes it like the signatures of a catalog: `{total: number; rows: {id: string}[] /* 3 items */}`.
///
/// The names of members are written, so an object that has a person's data as its names shows them. An
/// object with too many is written as `{[name: string]: number}`. When the whole is too long, the objects
/// with the most members are written that way first. Data that is too long without any name is `any`.
pub(super) fn shape(value: &Value) -> String {
    let mut most = MAX_MEMBERS;
    loop {
        let mut text = String::new();
        write(&[value], most, &mut text);
        if text.len() <= MAX_SHAPE {
            return text;
        }
        if most == 0 {
            return "any".to_owned();
        }
        most /= 2;
    }
}

/// What some values have in common. `most` is how many members of an object are named.
fn write(values: &[&Value], most: usize, text: &mut String) {
    let mut forms = BTreeSet::new();
    let mut objects = Vec::new();
    let mut lists = Vec::new();
    for value in values {
        match value {
            Value::Null => drop(forms.insert("null")),
            Value::Bool(_) => drop(forms.insert("boolean")),
            Value::Number(_) => drop(forms.insert("number")),
            Value::String(_) => drop(forms.insert("string")),
            Value::Array(items) => lists.push(items),
            Value::Object(object) => objects.push(object),
        }
    }
    let mut forms: Vec<String> = forms.into_iter().map(str::to_owned).collect();

    if !objects.is_empty() {
        let mut members: BTreeMap<&str, Vec<&Value>> = BTreeMap::new();
        for (name, value) in objects.iter().copied().flatten() {
            members.entry(name).or_default().push(value);
        }
        let mut form = String::from("{");
        if members.len() > most {
            let values: Vec<&Value> = members.into_values().flatten().collect();
            form.push_str("[name: string]: ");
            write(&values, most, &mut form);
        } else {
            for (index, (name, values)) in members.into_iter().enumerate() {
                if index > 0 {
                    form.push_str("; ");
                }
                if is_identifier(name) {
                    form.push_str(name);
                } else {
                    form.push_str(&quoted(name));
                }
                let always = values.len() == objects.len();
                form.push_str(if always { ": " } else { "?: " });
                write(&values, most, &mut form);
            }
        }
        form.push('}');
        forms.push(form);
    }

    let lengths = lists.iter().map(|items| items.len());
    if let (Some(least), Some(longest)) = (lengths.clone().min(), lengths.max()) {
        let items: Vec<&Value> = lists.into_iter().flatten().collect();
        let mut form = String::new();
        if items.is_empty() {
            form.push_str("any");
        } else {
            write(&items, most, &mut form);
        }
        if kinds(&items) > 1 {
            form = format!("({form})");
        }
        let count = if least == longest {
            longest.to_string()
        } else {
            format!("{least} to {longest}")
        };
        forms.push(format!("{form}[] /* {count} items */"));
    }
    text.push_str(&forms.join(" | "));
}

/// How many JSON types some values have.
fn kinds(values: &[&Value]) -> usize {
    let kinds = values.iter().copied().map(std::mem::discriminant);
    kinds.collect::<HashSet<_>>().len()
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;

    #[test]
    fn it_names_members_and_types_and_never_a_value() {
        let value = json!({
            "total": 267, "note": null, "tags": [], "two words": true,
            "rows": [{ "id": "secret", "n": 1 }, { "id": "other" }, { "id": 5, "n": 2 }],
            "grid": [[1, 2], [3]]
        });
        assert_eq!(
            shape(&value),
            "{grid: number[] /* 1 to 2 items */[] /* 2 items */; note: null; \
             rows: {id: number | string; n?: number}[] /* 3 items */; \
             tags: any[] /* 0 items */; total: number; \"two words\": boolean}"
        );
        assert_eq!(shape(&json!([1, "a"])), "(number | string)[] /* 2 items */");
    }

    #[test]
    fn a_text_ends_no_line_and_turns_no_direction() {
        let text = "a\n\r\t\"\\ \u{7f}\u{85}\u{61c}\u{200e}\u{200f}\u{2028}\u{2029}\u{202a}\u{202e}\u{2066}\u{2069} é…\u{202f}漢";
        let written = quoted(text);
        assert_eq!(
            written,
            "\"a\\n\\r\\t\\\"\\\\ \\u007f\\u0085\\u061c\\u200e\\u200f\\u2028\\u2029\\u202a\\u202e\\u2066\\u2069 é…\u{202f}漢\""
        );
        assert_eq!(
            serde_json::from_str::<String>(&written).ok().as_deref(),
            Some(text)
        );
        assert_eq!(
            shape(&json!({ "x\u{2028}y": 1 })),
            "{\"x\\u2028y\": number}"
        );
    }

    #[test]
    fn an_object_with_very_many_members_is_a_map_and_none_of_its_names_is_told() {
        let people = |count: usize| -> Value {
            let people = (0..count).map(|n| (format!("person{n}"), json!({ "age": n })));
            Value::Object(people.collect())
        };
        assert!(shape(&people(100)).starts_with("{person0: {age: number}; "));
        assert_eq!(shape(&people(101)), "{[name: string]: {age: number}}");
        // Also when each object of a list has few, and they are never the same.
        let rows: Vec<Value> = (0..101).map(|n| json!({ format!("p{n}"): n })).collect();
        assert_eq!(
            shape(&json!(rows)),
            "{[name: string]: number}[] /* 101 items */"
        );
    }

    #[test]
    fn the_whole_text_has_a_limit_and_the_widest_objects_give_way_first() {
        let wide = |inner: &Value| -> Value {
            let members = (0..100).map(|n| (format!("k{n}"), inner.clone()));
            Value::Object(members.collect())
        };
        let nested = json!({ "total": 1, "by_day": wide(&wide(&json!({ "n": 1 }))) });
        assert_eq!(
            shape(&nested),
            "{by_day: {[name: string]: {[name: string]: {n: number}}}; total: number}"
        );
        // A name may be long too.
        let long = json!({ "x".repeat(MAX_SHAPE): 1 });
        assert_eq!(shape(&long), "{[name: string]: number}");
        // Without a name in it, the text can still be longer than the data.
        let mixed =
            |depth: usize| (0..depth).fold(json!(1), |inner, _| json!([inner, { "a": inner }]));
        assert!(shape(&mixed(3)).starts_with("({a: "));
        for depth in 10..15 {
            assert_eq!(shape(&mixed(depth)), "any", "{depth}");
        }
    }
}
