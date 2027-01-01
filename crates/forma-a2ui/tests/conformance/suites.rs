//! Upstream's suites as data, and the profile's answer for each case.

use std::collections::BTreeMap;
use std::fs;
use std::path::{Path, PathBuf};

use serde_json::{Map, Value};
use yaml_rust2::{Yaml, YamlLoader};

/// What one side does with a case: `conformance.json` spells it out.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) enum Answer {
    Run(Rules),
    /// `later` or `declined`.
    LeftOut(String),
}

/// How a step is checked: CONFORMANCE.md, "Rules for a case with no mark".
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum Rules {
    /// The suite has no run to close, such as one about catalog documents.
    None,
    /// Each step is one closed run.
    Strict,
    /// The run stays open.
    Streaming,
}

/// One suite on the validator's side.
#[derive(Debug, Clone, Default)]
pub(crate) struct Suite {
    pub(crate) gate: String,
    pub(crate) answers: BTreeMap<String, Answer>,
}

/// A case with what its suite says for all of its cases.
#[derive(Debug, Clone)]
pub(crate) struct Case {
    pub(crate) name: String,
    pub(crate) rules: Rules,
    pub(crate) fields: Map<String, Value>,
    /// The file's own members beside `tests`: `schema` and `catalog`.
    pub(crate) suite: Map<String, Value>,
}

pub(crate) fn repository() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR")).join("../..")
}

fn text(path: &Path) -> String {
    fs::read_to_string(path).unwrap_or_else(|error| panic!("{}: {error}", path.display()))
}

pub(crate) fn json(path: &Path) -> Value {
    serde_json::from_str(&text(path)).unwrap_or_else(|error| panic!("{}: {error}", path.display()))
}

/// A vendored JSON document, by its path in upstream's repository.
pub(crate) fn upstream(path: &str) -> Value {
    json(&repository().join("spec/vendor/a2ui/upstream").join(path))
}

/// The suites of the validator's side, with the answer for every case.
pub(crate) fn profile() -> BTreeMap<String, Suite> {
    let document = json(&repository().join("docs/design/agent-ui/conformance.json"));
    let sides = document["sides"]["validator"]
        .as_object()
        .expect("the validator's side");
    let suites = sides.iter().map(|(path, entry)| {
        let mut suite = Suite {
            gate: entry["gate"].as_str().expect("a gate").to_owned(),
            ..Suite::default()
        };
        for group in entry["groups"].as_array().expect("groups") {
            let answer = match (group["answer"].as_str(), group["rules"].as_str()) {
                (Some("run"), None) => Answer::Run(Rules::None),
                (Some("run"), Some("strict")) => Answer::Run(Rules::Strict),
                (Some("run"), Some("streaming")) => Answer::Run(Rules::Streaming),
                (Some(left_out @ ("later" | "declined")), _) => {
                    Answer::LeftOut(left_out.to_owned())
                }
                other => panic!("{path}: the validator has no answer {other:?}"),
            };
            for name in group["cases"].as_array().expect("cases") {
                let name = name.as_str().expect("a case name").to_owned();
                let twice = suite.answers.insert(name, answer.clone());
                assert!(twice.is_none(), "{path}: a case has two answers");
            }
        }
        (path.clone(), suite)
    });
    suites.collect()
}

/// The cases of one file, each named by its `name`, else its `id`, else its `description`.
pub(crate) fn cases(path: &str, suite: &Suite) -> Vec<Case> {
    let file = repository().join("spec/vendor/a2ui/upstream").join(path);
    let document = if path.ends_with(".yaml") {
        yaml(&text(&file)).unwrap_or_else(|error| panic!("{path}: {error}"))
    } else {
        json(&file)
    };
    let (entries, shared) = match document {
        Value::Array(entries) => (entries, Map::new()),
        Value::Object(mut shared) => match shared.remove("tests") {
            Some(Value::Array(entries)) => (entries, shared),
            _ => panic!("{path}: no list of tests"),
        },
        _ => panic!("{path}: neither a list nor an object"),
    };
    assert!(!entries.is_empty(), "{path}: the file yields no cases");
    let cases = entries.into_iter().map(|entry| {
        let Value::Object(fields) = entry else {
            panic!("{path}: a case is not an object");
        };
        let name = ["name", "id", "description"]
            .iter()
            .find_map(|key| fields.get(*key)?.as_str());
        let name = name
            .unwrap_or_else(|| panic!("{path}: a case has no name"))
            .to_owned();
        let rules = match suite.answers.get(&name) {
            Some(Answer::Run(rules)) => *rules,
            _ => Rules::None,
        };
        Case {
            name,
            rules,
            fields,
            suite: shared.clone(),
        }
    });
    cases.collect()
}

/// Reads one YAML 1.2 document into JSON values.
pub(crate) fn yaml(text: &str) -> Result<Value, String> {
    let documents = YamlLoader::load_from_str(text).map_err(|error| error.to_string())?;
    let [document] = documents.as_slice() else {
        return Err(format!(
            "{} documents where one is expected",
            documents.len()
        ));
    };
    plain(document)
}

fn plain(node: &Yaml) -> Result<Value, String> {
    Ok(match node {
        Yaml::Null => Value::Null,
        Yaml::Boolean(value) => Value::from(*value),
        Yaml::Integer(value) => Value::from(*value),
        Yaml::Real(text) => {
            let number = text.parse().ok().and_then(serde_json::Number::from_f64);
            Value::Number(number.ok_or_else(|| format!("{text} is no JSON number"))?)
        }
        Yaml::String(text) => Value::from(text.as_str()),
        Yaml::Array(items) => Value::Array(items.iter().map(plain).collect::<Result<_, _>>()?),
        Yaml::Hash(entries) => {
            let entry = |(name, value): (&Yaml, &Yaml)| {
                let name = name
                    .as_str()
                    .ok_or_else(|| format!("{name:?} is no JSON name"))?;
                Ok::<_, String>((name.to_owned(), plain(value)?))
            };
            Value::Object(entries.iter().map(entry).collect::<Result<_, _>>()?)
        }
        Yaml::Alias(_) | Yaml::BadValue => {
            return Err("an alias or a value that cannot be read".to_owned())
        }
    })
}

/// Fails on a key the harness does not know: a key that is passed over is a check that never ran.
pub(crate) fn only_keys(object: &Map<String, Value>, known: &[&str]) -> Result<(), String> {
    match object.keys().find(|key| !known.contains(&key.as_str())) {
        Some(key) => Err(format!("the harness does not know the key {key:?}")),
        None => Ok(()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn yaml_is_read_as_version_1_2() {
        let text = "a: on\nb: yes\nc: 1.0e+308\nd: 12:30:45\ne: null\nf: \"1.0\"\ng: &x [1, true]\nh: *x\n";
        let expected = json!({
            "a": "on", "b": "yes", "c": 1.0e308, "d": "12:30:45", "e": null, "f": "1.0",
            "g": [1, true], "h": [1, true],
        });
        assert_eq!(yaml(text), Ok(expected));
        assert!(yaml("a: 1\n---\nb: 2\n").is_err());
        assert!(yaml("1: one\n").is_err());
    }

    #[test]
    fn an_unknown_key_fails() {
        let object = json!({ "name": "x", "expectNothing": 1 });
        let object = object.as_object().expect("an object");
        assert_eq!(only_keys(object, &["name", "expectNothing"]), Ok(()));
        assert!(only_keys(object, &["name"]).is_err_and(|error| error.contains("expectNothing")));
    }

    #[test]
    #[should_panic(expected = "yields no cases")]
    fn a_suite_file_without_cases_fails() {
        // A vendored file whose list of tests has been emptied reads as `{"tests": []}`.
        let folder = tempfile("empty-suite.json", r#"{"tests": []}"#);
        cases(&folder, &Suite::default());
    }

    /// A file of this test, by its path from the vendored folder.
    fn tempfile(name: &str, text: &str) -> String {
        let folder = Path::new(env!("CARGO_TARGET_TMPDIR"));
        fs::write(folder.join(name), text).expect("the target folder can be written");
        folder.join(name).display().to_string()
    }
}
