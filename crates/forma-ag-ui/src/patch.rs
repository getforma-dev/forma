//! JSON Patch (RFC 6902) over a value the page also holds.
//!
//! The guard applies every change it lets through, so it knows the value the
//! next change is made against. A patch applies whole or not at all.

use serde_json::{Map, Value};

use crate::check::MAX_DEPTH;

/// The most data one patch may copy inside the value: the size of the largest
/// event a page reads. Without it, thirty `copy` operations make a gigabyte.
const MAX_COPIED: usize = 1 << 20;

/// The largest state a page takes, by [`count_values`]. It sends it back with every request.
pub(crate) const MAX_STATE: usize = 100_000;

/// Names that JavaScript objects inherit.
const PROTOTYPE_KEYS: [&str; 3] = ["__proto__", "constructor", "prototype"];

#[derive(Debug, PartialEq)]
pub(crate) enum PatchError {
    /// The operation at this place in the patch does not apply.
    Step(usize, &'static str),
    /// Every operation applies, and the result is not an object.
    NotAnObject,
}

/// Applies `patch`, whose operations have already been checked against the
/// schema. On an error `document` is as it was.
pub(crate) fn apply(
    document: &mut Value,
    patch: &mut [Value],
    keep_object: bool,
) -> Result<(), PatchError> {
    let mut budget = MAX_COPIED;
    // One operation that is not a move changes the value last or not at all, so
    // the usual change needs no copy of the whole value.
    if let [only] = patch {
        if text(only, "op") != "move" && !text(only, "path").is_empty() {
            return step(document, only, &mut budget).map_err(|why| PatchError::Step(0, why));
        }
    }
    let mut next = document.clone();
    for (at, operation) in patch.iter_mut().enumerate() {
        step(&mut next, operation, &mut budget).map_err(|why| PatchError::Step(at, why))?;
    }
    if keep_object && !next.is_object() {
        return Err(PatchError::NotAnObject);
    }
    *document = next;
    Ok(())
}

fn text<'a>(operation: &'a Value, name: &str) -> &'a str {
    operation
        .get(name)
        .and_then(Value::as_str)
        .unwrap_or_default()
}

fn step(
    document: &mut Value,
    operation: &mut Value,
    budget: &mut usize,
) -> Result<(), &'static str> {
    let value = operation
        .get_mut("value")
        .map(Value::take)
        .unwrap_or_default();
    let path = tokens(text(operation, "path"));
    let from = tokens(text(operation, "from"));
    // A page does not apply such a patch, and would go on with another state than this one.
    if [&path, &from]
        .into_iter()
        .flatten()
        .any(|token| PROTOTYPE_KEYS.contains(&token.as_str()))
    {
        return Err("a path goes through a prototype key");
    }
    match text(operation, "op") {
        "add" => insert(document, &path, value),
        "remove" => remove(document, &path).map(drop),
        "replace" => {
            fits(&path, &value)?;
            *find(document, &path)? = value;
            Ok(())
        }
        "move" => {
            if path.len() > from.len() && path.starts_with(&from) {
                return Err("a value cannot move into itself");
            }
            if path == from {
                return find(document, &from).map(drop);
            }
            let moved = remove(document, &from)?;
            insert(document, &path, moved)
        }
        "copy" => {
            let source = find(document, &from)?;
            *budget = budget
                .checked_sub(weight(source))
                .ok_or("it copies too much data")?;
            let copied = source.clone();
            insert(document, &path, copied)
        }
        "test" => {
            if same(find(document, &path)?, &value) {
                Ok(())
            } else {
                Err("the test does not hold")
            }
        }
        _ => Err("the operation is unknown"),
    }
}

/// The reference tokens of a JSON Pointer. The empty pointer has none.
fn tokens(pointer: &str) -> Vec<String> {
    pointer
        .split('/')
        .skip(1)
        .map(|token| token.replace("~1", "/").replace("~0", "~"))
        .collect()
}

const NO_VALUE: &str = "there is no value at the path";

fn index(token: &str) -> Option<usize> {
    let canonical = token == "0" || !token.starts_with(['0', '+']);
    token.parse().ok().filter(|_| canonical)
}

fn find<'a>(document: &'a mut Value, path: &[String]) -> Result<&'a mut Value, &'static str> {
    path.iter().try_fold(document, |parent, token| {
        match parent {
            Value::Object(object) => object.get_mut(token),
            Value::Array(array) => index(token).and_then(|at| array.get_mut(at)),
            _ => None,
        }
        .ok_or(NO_VALUE)
    })
}

fn insert(document: &mut Value, path: &[String], value: Value) -> Result<(), &'static str> {
    fits(path, &value)?;
    let Some((last, parents)) = path.split_last() else {
        *document = value;
        return Ok(());
    };
    match find(document, parents)? {
        Value::Object(object) => {
            object.insert(last.clone(), value);
        }
        Value::Array(array) if last == "-" => array.push(value),
        Value::Array(array) => {
            let at = index(last)
                .filter(|at| *at <= array.len())
                .ok_or("the list has no such place")?;
            array.insert(at, value);
        }
        _ => return Err(NO_VALUE),
    }
    Ok(())
}

fn remove(document: &mut Value, path: &[String]) -> Result<Value, &'static str> {
    let Some((last, parents)) = path.split_last() else {
        return Err("the whole value cannot be removed");
    };
    match find(document, parents)? {
        Value::Object(object) => object.remove(last),
        Value::Array(array) => index(last)
            .filter(|at| *at < array.len())
            .map(|at| array.remove(at)),
        _ => None,
    }
    .ok_or(NO_VALUE)
}

/// Refuses a value that would nest the document deeper than an event may be,
/// so that the document can still be sent as a snapshot.
fn fits(path: &[String], value: &Value) -> Result<(), &'static str> {
    if path.len() + depth(value) < MAX_DEPTH {
        Ok(())
    } else {
        Err("the result is nested too deep")
    }
}

// The walks below recurse no deeper than `MAX_DEPTH`: an event's depth is
// checked before its patch is read, and `fits` holds the document to the same.

fn depth(value: &Value) -> usize {
    match value {
        Value::Array(array) => 1 + array.iter().map(depth).max().unwrap_or(0),
        Value::Object(object) => 1 + object.values().map(depth).max().unwrap_or(0),
        _ => 0,
    }
}

/// How many values a page counts in this one: each value, and one more for every 16
/// characters of a text. A page takes no state and no changed activity of more than
/// 100,000.
#[must_use]
pub fn count_values(value: &Value) -> usize {
    1 + match value {
        Value::String(text) => text.encode_utf16().count() / 16,
        Value::Array(array) => array.iter().map(count_values).sum(),
        Value::Object(object) => object.values().map(count_values).sum(),
        _ => 0,
    }
}

fn weight(value: &Value) -> usize {
    1 + match value {
        Value::String(text) => text.len(),
        Value::Array(array) => array.iter().map(weight).sum(),
        Value::Object(object) => object
            .iter()
            .map(|(name, value)| name.len() + weight(value))
            .sum(),
        _ => 0,
    }
}

/// Equality as RFC 6902 has it: numbers by value, so `1` equals `1.0`.
pub(crate) fn same(left: &Value, right: &Value) -> bool {
    let fields = |left: &Map<String, Value>, right: &Map<String, Value>| {
        left.len() == right.len()
            && left
                .iter()
                .all(|(name, value)| right.get(name).is_some_and(|other| same(value, other)))
    };
    match (left, right) {
        (Value::Number(a), Value::Number(b)) => a == b || a.as_f64() == b.as_f64(),
        (Value::Array(a), Value::Array(b)) => {
            a.len() == b.len() && a.iter().zip(b).all(|(a, b)| same(a, b))
        }
        (Value::Object(a), Value::Object(b)) => fields(a, b),
        _ => left == right,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn patched(document: Value, mut patch: Value) -> Result<Value, (Value, PatchError)> {
        let mut document = document;
        let operations = patch.as_array_mut().expect("a patch is a list");
        match apply(&mut document, operations, false) {
            Ok(()) => Ok(document),
            Err(error) => Err((document, error)),
        }
    }

    #[test]
    fn every_operation_does_what_rfc_6902_says() {
        for (document, patch, expected) in [
            (
                json!({"a": 1}),
                json!([{"op": "add", "path": "/b", "value": 2}]),
                json!({"a": 1, "b": 2}),
            ),
            (
                json!([1, 3]),
                json!([{"op": "add", "path": "/1", "value": 2}]),
                json!([1, 2, 3]),
            ),
            (
                json!([1]),
                json!([{"op": "add", "path": "/-", "value": 2}]),
                json!([1, 2]),
            ),
            (
                json!([1]),
                json!([{"op": "add", "path": "/1", "value": 2}]),
                json!([1, 2]),
            ),
            (
                json!({"a": 1}),
                json!([{"op": "add", "path": "", "value": [0]}]),
                json!([0]),
            ),
            (
                json!({"a": 1, "b": 2}),
                json!([{"op": "remove", "path": "/a"}]),
                json!({"b": 2}),
            ),
            (
                json!([1, 2]),
                json!([{"op": "remove", "path": "/0"}]),
                json!([2]),
            ),
            (
                json!({"a": 1}),
                json!([{"op": "replace", "path": "/a", "value": null}]),
                json!({"a": null}),
            ),
            (
                json!({"a": [1, 2]}),
                json!([{"op": "move", "from": "/a/0", "path": "/a/1"}]),
                json!({"a": [2, 1]}),
            ),
            (
                json!({"a": 1}),
                json!([{"op": "move", "from": "/a", "path": "/a"}]),
                json!({"a": 1}),
            ),
            (
                json!({"a": {"x": 1}}),
                json!([{"op": "copy", "from": "/a", "path": "/b"}]),
                json!({"a": {"x": 1}, "b": {"x": 1}}),
            ),
            (
                json!({"n": 1}),
                json!([{"op": "test", "path": "/n", "value": 1.0}, {"op": "remove", "path": "/n"}]),
                json!({}),
            ),
            (
                json!({"a/b": {"~": 1}}),
                json!([{"op": "replace", "path": "/a~1b/~0", "value": 2}]),
                json!({"a/b": {"~": 2}}),
            ),
            (
                json!({"~1": 1}),
                json!([{"op": "remove", "path": "/~01"}]),
                json!({}),
            ),
        ] {
            assert_eq!(patched(document, patch.clone()), Ok(expected), "{patch}");
        }
    }

    #[test]
    fn a_patch_that_does_not_apply_leaves_the_value_as_it_was() {
        let document = json!({"list": [1, 2], "text": "t"});
        for (patch, at) in [
            (json!([{"op": "add", "path": "/none/x", "value": 1}]), 0),
            (json!([{"op": "add", "path": "/list/3", "value": 1}]), 0),
            (json!([{"op": "add", "path": "/text/x", "value": 1}]), 0),
            (json!([{"op": "remove", "path": "/none"}]), 0),
            (json!([{"op": "remove", "path": "/list/2"}]), 0),
            (json!([{"op": "remove", "path": "/list/00"}]), 0),
            (json!([{"op": "remove", "path": "/list/-"}]), 0),
            (json!([{"op": "remove", "path": ""}]), 0),
            (json!([{"op": "replace", "path": "/none", "value": 1}]), 0),
            (
                json!([{"op": "test", "path": "/text", "value": "other"}]),
                0,
            ),
            (
                json!([{"op": "move", "from": "/list", "path": "/list/0"}]),
                0,
            ),
            (
                json!([{"op": "move", "from": "/text", "path": "/none/x"}]),
                0,
            ),
            (
                json!([{"op": "remove", "path": "/text"}, {"op": "remove", "path": "/none"}]),
                1,
            ),
        ] {
            let (left, error) = patched(document.clone(), patch.clone()).expect_err("refused");
            assert_eq!(left, document, "{patch}");
            assert!(
                matches!(error, PatchError::Step(step, _) if step == at),
                "{patch}"
            );
        }
    }

    /// Found by `e2e/agent-ui/fuzz.test.mjs`: the page passed over a change that this side had made.
    #[test]
    fn a_path_through_a_prototype_key_does_not_apply_as_on_the_page() {
        let document = json!({"a": {"constructor": 1}, "list": [1]});
        for patch in [
            json!([{"op": "add", "path": "/prototype", "value": []}]),
            json!([{"op": "add", "path": "/a/__proto__", "value": 1}]),
            json!([{"op": "replace", "path": "/a/constructor", "value": 2}]),
            json!([{"op": "remove", "path": "/a/constructor"}]),
            json!([{"op": "test", "path": "/a/constructor", "value": 1}]),
            json!([{"op": "copy", "from": "/a/constructor", "path": "/b"}]),
            json!([{"op": "move", "from": "/a/constructor", "path": "/b"}]),
        ] {
            let refused = PatchError::Step(0, "a path goes through a prototype key");
            let expected = Err((document.clone(), refused));
            assert_eq!(
                patched(document.clone(), patch.clone()),
                expected,
                "{patch}"
            );
        }
        // Inside a value it is an ordinary member on both sides.
        let whole = json!([{"op": "replace", "path": "/a", "value": {"constructor": 2}}]);
        let changed = json!({"a": {"constructor": 2}, "list": [1]});
        assert_eq!(patched(document, whole), Ok(changed));
    }

    #[test]
    fn a_value_cannot_move_into_itself() {
        // Once the first is out, the second has its place, so the path exists.
        let document = json!([{"a": 1}, {"b": 2}]);
        let patch = json!([{"op": "move", "from": "/0", "path": "/0/x"}]);
        let refused = PatchError::Step(0, "a value cannot move into itself");
        assert_eq!(patched(document.clone(), patch), Err((document, refused)));
    }

    #[test]
    fn copies_and_depth_are_bounded() {
        let mut doubling = vec![json!({"op": "add", "path": "/a", "value": ["x".repeat(1000)]})];
        doubling.extend((0..40).map(|_| json!({"op": "copy", "from": "/a", "path": "/a/-"})));
        let (left, error) = patched(json!({}), Value::Array(doubling)).expect_err("refused");
        assert_eq!(left, json!({}));
        assert!(matches!(
            error,
            PatchError::Step(_, "it copies too much data")
        ));

        let mut document = json!({});
        let mut path = String::new();
        let mut refused = None;
        for level in 1..200 {
            path.push_str("/a");
            let mut patch = [json!({"op": "add", "path": path, "value": {}})];
            if let Err(error) = apply(&mut document, &mut patch, true) {
                refused = Some((level, error));
                break;
            }
        }
        let expected = PatchError::Step(0, "the result is nested too deep");
        assert_eq!(refused, Some((MAX_DEPTH - 1, expected)));
        assert_eq!(depth(&document), MAX_DEPTH - 1);
    }
}
