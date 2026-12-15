//! One-line JSON for props refusals, behind the `json` feature (FORMA-384).
//!
//! The object's field names are stable; `docs/DIAGNOSTICS.md` lists them:
//! `code`, `family`, `message` (the `Display` text), `route`, `prop_path`,
//! `ts` and `rust`. A field the error does not have is `null`, so a reader
//! never needs to test whether a key is present.
use super::{PropsError, PropsSource};
use serde::{Serialize, Serializer};

/// A declaration's position: `{"file", "line", "col"}`, one-based.
#[derive(Serialize)]
struct Location<'a> {
    file: &'a str,
    line: u32,
    col: u32,
}

impl<'a> Location<'a> {
    fn of(source: &'a Option<Box<PropsSource>>) -> Option<Self> {
        source.as_deref().map(|source| Location {
            file: &source.file,
            line: source.line,
            col: source.column,
        })
    }
}

/// The serialized shape of a [`PropsError`].
#[derive(Serialize)]
struct PropsErrorJson<'a> {
    code: &'a str,
    family: &'a str,
    message: String,
    route: Option<&'a str>,
    prop_path: &'a str,
    ts: Option<Location<'a>>,
    rust: Option<Location<'a>>,
}

/// The family of a code: the part before its first `-` (`BIND`, `RENDER`).
pub(crate) fn family(code: &str) -> &str {
    code.split_once('-').map_or(code, |(family, _)| family)
}

impl Serialize for PropsError {
    fn serialize<S: Serializer>(&self, serializer: S) -> Result<S::Ok, S::Error> {
        PropsErrorJson {
            code: self.code,
            family: family(self.code),
            message: self.to_string(),
            // A schema error found before binding has no route yet.
            route: Some(self.route.as_str()).filter(|route| !route.is_empty()),
            // An empty path is the props root (`<root>` in the message).
            prop_path: &self.path,
            ts: Location::of(&self.typescript),
            rust: Location::of(&self.rust),
        }
        .serialize(serializer)
    }
}

impl PropsError {
    /// The refusal as one line of JSON: `code`, `family`, `message` (the
    /// `Display` text), `route` (`null` before binding), `prop_path` (empty
    /// for the props root), and `ts` and `rust`, each `{"file", "line",
    /// "col"}` or `null`. Requires the `json` feature.
    pub fn to_json(&self) -> String {
        // Only string keys and plain values: serializing cannot fail. If it
        // ever did, the line still carries the code and the message.
        serde_json::to_string(self).unwrap_or_else(|_| {
            serde_json::json!({
                "code": self.code,
                "family": family(self.code),
                "message": self.to_string(),
                "route": null,
                "prop_path": null,
                "ts": null,
                "rust": null,
            })
            .to_string()
        })
    }
}
