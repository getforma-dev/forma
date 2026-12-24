//! JSON Pointers (RFC 6901): the paths of problems, and the paths into a surface's data.

use std::borrow::Cow;
use std::fmt;

use serde_json::Value;

/// Names JavaScript objects inherit. As a path segment, a data key or an id they are refused.
const PROTOTYPE_KEYS: [&str; 3] = ["__proto__", "constructor", "prototype"];

/// Why a path was refused.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
#[non_exhaustive]
pub enum PointerError {
    /// It is not a JSON Pointer: it does not start with `/`, or a `~` is not followed by `0` or `1`.
    Syntax,
    /// One segment is `__proto__`, `constructor` or `prototype`.
    PrototypeKey,
}

impl fmt::Display for PointerError {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        formatter.write_str(match self {
            Self::Syntax => "is not a JSON Pointer",
            Self::PrototypeKey => "names a prototype key",
        })
    }
}

impl std::error::Error for PointerError {}

/// Whether a name is one that JavaScript objects inherit.
#[must_use]
pub fn is_prototype_key(name: &str) -> bool {
    PROTOTYPE_KEYS.contains(&name)
}

/// The segments of an absolute path into a surface's data, unescaped.
///
/// `""` and `/` are the root. Empty segments are dropped, as A2UI reads them: `/a//b/` is `/a/b`.
///
/// # Errors
///
/// [`PointerError`] when the path is malformed or holds a prototype key.
pub fn parse(path: &str) -> Result<Vec<String>, PointerError> {
    if !path.is_empty() && !path.starts_with('/') {
        return Err(PointerError::Syntax);
    }
    segments(path)
}

/// Checks the path of a binding, which may also be relative to the item of a list.
pub(crate) fn check_binding(path: &str) -> Result<(), PointerError> {
    segments(path).map(drop)
}

/// The path of a list, read once for the many items it is used in.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct DataPath {
    /// Whether it goes on from the item of a list. One that starts with `/` stands alone.
    relative: bool,
    segments: Vec<String>,
}

impl DataPath {
    /// Keeps the first `most` segments: a path may be as long as a message. `""` and `.` are the item
    /// itself. So is a malformed path, which no checked message holds.
    pub(crate) fn new(path: &str, most: usize) -> Self {
        let mut segments = segments(path).unwrap_or_default();
        segments.truncate(most);
        if path == "." {
            segments.clear();
        }
        Self {
            relative: !path.starts_with('/'),
            segments,
        }
    }

    pub(crate) fn inside(&self, item: &[String]) -> Vec<String> {
        let item = if self.relative { item } else { &[] };
        [item, &self.segments].concat()
    }
}

fn segments(text: &str) -> Result<Vec<String>, PointerError> {
    names(text)?.map(|name| Ok(name?.into_owned())).collect()
}

/// The segments one after the other. What is not escaped is not copied.
pub(crate) fn names(
    text: &str,
) -> Result<impl Iterator<Item = Result<Cow<'_, str>, PointerError>>, PointerError> {
    // The syntax of the whole path comes first: it counts also where a prototype key does not.
    let mut after_tilde = text.split('~').skip(1);
    if !after_tilde.all(|rest| rest.starts_with(['0', '1'])) {
        return Err(PointerError::Syntax);
    }
    let segments = text.split('/').filter(|segment| !segment.is_empty());
    Ok(segments.map(|segment| {
        let name = if segment.contains('~') {
            Cow::Owned(segment.replace("~1", "/").replace("~0", "~"))
        } else {
            Cow::Borrowed(segment)
        };
        if is_prototype_key(&name) {
            return Err(PointerError::PrototypeKey);
        }
        Ok(name)
    }))
}

/// The longest path to a value, in bytes. Every problem, call and reference holds a copy of its path.
pub(crate) const MAX_PATH: usize = 1_024;

/// The first place in a value that is past one of the two limits every walk relies on.
#[derive(Debug)]
pub(crate) struct Limit {
    /// Where. For a path that is too long, the value around it.
    pub(crate) path: String,
    /// The value is nested too deep, not its path too long.
    pub(crate) deep: bool,
    pub(crate) says: String,
}

/// Finds a value nested deeper than `most` levels, or with a path longer than [`MAX_PATH`].
pub(crate) fn past_limit(value: &Value, most: usize) -> Option<Limit> {
    first_past(value, most, &mut String::new(), 0)
}

fn first_past(value: &Value, most: usize, path: &mut String, depth: usize) -> Option<Limit> {
    if depth > most {
        return Some(Limit {
            path: path.clone(),
            deep: true,
            says: format!("is nested deeper than {most}"),
        });
    }
    let length = path.len();
    let mut inside = |name: &str, child: &Value| {
        push(path, name);
        let found = if path.len() > MAX_PATH {
            Some(Limit {
                path: path.get(..length).unwrap_or_default().to_owned(),
                deep: false,
                says: format!("holds a value whose path is longer than {MAX_PATH} bytes"),
            })
        } else {
            first_past(child, most, path, depth + 1)
        };
        path.truncate(length);
        found
    };
    match value {
        Value::Array(items) => {
            let mut items = items.iter().enumerate();
            items.find_map(|(index, item)| inside(&index.to_string(), item))
        }
        Value::Object(object) => object.iter().find_map(|(name, child)| inside(name, child)),
        _ => None,
    }
}

/// Adds one segment to a path, escaped.
pub(crate) fn push(path: &mut String, name: &str) {
    path.push('/');
    for character in name.chars() {
        match character {
            '~' => path.push_str("~0"),
            '/' => path.push_str("~1"),
            other => path.push(other),
        }
    }
}

/// The path with one more segment.
pub(crate) fn join(path: &str, name: &str) -> String {
    let mut joined = path.to_owned();
    push(&mut joined, name);
    joined
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_path_is_split_and_unescaped() {
        let names = |path| parse(path).map(|names| names.join("|"));
        assert_eq!(names("/user/name"), Ok("user|name".to_owned()));
        assert_eq!(names("/a~1b/c~0d"), Ok("a/b|c~d".to_owned()));
        // `~01` is `~1`, never `/`: the order of the two replacements matters.
        assert_eq!(names("/m~01/~10/~00"), Ok("m~1|/0|~0".to_owned()));
        assert_eq!(names("//a///b//"), Ok("a|b".to_owned()));
        assert_eq!(parse(""), Ok(Vec::new()));
        assert_eq!(parse("/"), Ok(Vec::new()));
    }

    #[test]
    fn a_malformed_path_or_a_prototype_key_is_refused() {
        for path in ["user", "invalid path [0]", "/a/~2", "/a~", "/~"] {
            assert_eq!(parse(path), Err(PointerError::Syntax), "{path}");
        }
        for path in ["/__proto__/x", "/a/constructor", "/a/prototype/b"] {
            assert_eq!(parse(path), Err(PointerError::PrototypeKey), "{path}");
        }
        assert!(parse("/a/__proto/proto").is_ok());
        for path in ["/__proto__/a~2", "/a~2/__proto__", "/__proto__~/a"] {
            assert_eq!(parse(path), Err(PointerError::Syntax), "{path}");
        }
    }

    #[test]
    fn a_binding_may_be_relative() {
        for path in ["name", "/user/name", ".", "", "a~1b"] {
            assert_eq!(check_binding(path), Ok(()), "{path}");
        }
        assert_eq!(check_binding("a/~2"), Err(PointerError::Syntax));
        assert_eq!(
            check_binding("a/__proto__"),
            Err(PointerError::PrototypeKey)
        );
        assert_eq!(check_binding("__proto__/~2"), Err(PointerError::Syntax));
    }

    #[test]
    fn the_path_of_a_list_goes_on_from_the_item_it_is_in() {
        let item = ["rows".to_owned(), "1".to_owned()];
        let place = |path| DataPath::new(path, 3).inside(&item).join("|");
        assert_eq!(place("/a~1b/c"), "a/b|c");
        assert_eq!(place("/"), "");
        assert_eq!(place("cells/2"), "rows|1|cells|2");
        assert_eq!(place(""), "rows|1");
        assert_eq!(place("."), "rows|1");
        assert_eq!(place("/a/b/c/d/e"), "a|b|c");
    }

    #[test]
    fn a_name_is_escaped_into_a_path() {
        assert_eq!(join("/a", "b/c~d"), "/a/b~1c~0d");
    }
}
