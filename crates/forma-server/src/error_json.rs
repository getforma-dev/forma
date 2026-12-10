//! One-line JSON for the server's refusals, behind the `json` feature
//! (FORMA-384).
//!
//! Every object has the same stable core, documented in `docs/DIAGNOSTICS.md`:
//! `code`, `family`, `message` (the `Display` text), `route`, `prop_path`,
//! `ts` and `rust`, `null` where the error has no such field. Each type adds
//! its own structured fields: `ir_file` ([`IrLoadError`]), `component_path`
//! and `errors` ([`RenderError`]), `rel` and `href` ([`HeadLinkError`]).
//! A nested props refusal in `errors` has forma-ir's `PropsError` shape.
use crate::{FrameError, HeadLinkError, IrLoadError, RenderError};
use forma_ir::props::{PropsError, PropsSource};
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

/// The serialized shape shared by every server refusal.
#[derive(Serialize)]
struct ErrorJson<'a> {
    code: Option<&'a str>,
    family: Option<&'a str>,
    message: String,
    route: Option<&'a str>,
    prop_path: Option<&'a str>,
    ts: Option<Location<'a>>,
    rust: Option<Location<'a>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    ir_file: Option<&'a str>,
    #[serde(skip_serializing_if = "Option::is_none")]
    component_path: Option<&'a [String]>,
    #[serde(skip_serializing_if = "Option::is_none")]
    errors: Option<&'a [PropsError]>,
    #[serde(skip_serializing_if = "Option::is_none")]
    rel: Option<&'a str>,
    #[serde(skip_serializing_if = "Option::is_none")]
    href: Option<&'a str>,
}

impl<'a> ErrorJson<'a> {
    /// The core fields; the caller fills in what its error has.
    fn new(code: Option<&'a str>, message: String) -> Self {
        ErrorJson {
            code,
            family: code.map(|code| code.split_once('-').map_or(code, |(family, _)| family)),
            message,
            route: None,
            prop_path: None,
            ts: None,
            rust: None,
            ir_file: None,
            component_path: None,
            errors: None,
            rel: None,
            href: None,
        }
    }
}

/// A route, or `null` for one not attached yet.
fn route(route: &str) -> Option<&str> {
    Some(route).filter(|route| !route.is_empty())
}

/// One line of JSON. These shapes have only string keys and plain values, so
/// serializing cannot fail; if it ever did, the line still carries the code
/// and the message.
fn line<T: Serialize + std::fmt::Display>(error: &T, code: Option<&str>) -> String {
    serde_json::to_string(error).unwrap_or_else(|_| {
        let core = ErrorJson::new(code, error.to_string());
        serde_json::json!({
            "code": core.code,
            "family": core.family,
            "message": core.message,
            "route": null,
            "prop_path": null,
            "ts": null,
            "rust": null,
        })
        .to_string()
    })
}

impl Serialize for RenderError {
    fn serialize<S: Serializer>(&self, serializer: S) -> Result<S::Ok, S::Error> {
        let mut json = ErrorJson::new(Some(self.code()), self.to_string());
        json.route = route(self.route());
        json.prop_path = self.property_path();
        json.component_path = Some(self.component_path());
        json.errors = Some(match self {
            RenderError::Binding { errors, .. } => errors,
            _ => &[],
        });
        if let RenderError::Props { cause } = self {
            json.ts = Location::of(&cause.typescript);
            json.rust = Location::of(&cause.rust);
        }
        json.serialize(serializer)
    }
}

impl RenderError {
    /// The refusal as one line of JSON: the fields listed in
    /// `docs/DIAGNOSTICS.md` (`code`, `family`, `message`, `route`,
    /// `prop_path`, `ts`, `rust`), plus `component_path` and `errors` (the
    /// binding refusals of a `RENDER-405`, empty otherwise). Requires the
    /// `json` feature.
    pub fn to_json(&self) -> String {
        line(self, Some(self.code()))
    }
}

impl Serialize for IrLoadError {
    fn serialize<S: Serializer>(&self, serializer: S) -> Result<S::Ok, S::Error> {
        let mut json = ErrorJson::new(self.code(), self.to_string());
        json.route = route(&self.route);
        json.ir_file = Some(&self.ir_file);
        json.serialize(serializer)
    }
}

impl IrLoadError {
    /// The refusal as one line of JSON: the fields listed in
    /// `docs/DIAGNOSTICS.md`, plus `ir_file`. `code` and `family` are `null`
    /// for an error built by hand without a `LOAD-` code. Requires the
    /// `json` feature.
    pub fn to_json(&self) -> String {
        line(self, self.code())
    }
}

impl Serialize for HeadLinkError {
    fn serialize<S: Serializer>(&self, serializer: S) -> Result<S::Ok, S::Error> {
        let mut json = ErrorJson::new(Some(self.code()), self.to_string());
        json.rel = Some(self.rel());
        json.href = Some(self.href());
        json.serialize(serializer)
    }
}

impl HeadLinkError {
    /// The refusal as one line of JSON: the fields listed in
    /// `docs/DIAGNOSTICS.md`, plus the refused `rel` and `href`. Requires the
    /// `json` feature.
    pub fn to_json(&self) -> String {
        line(self, Some(self.code()))
    }
}

impl Serialize for FrameError {
    fn serialize<S: Serializer>(&self, serializer: S) -> Result<S::Ok, S::Error> {
        ErrorJson::new(Some(self.code()), self.to_string()).serialize(serializer)
    }
}

impl FrameError {
    /// The refusal as one line of JSON: the fields listed in
    /// `docs/DIAGNOSTICS.md`. Requires the `json` feature.
    pub fn to_json(&self) -> String {
        line(self, Some(self.code()))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{HeadLink, RenderCounts};
    use forma_ir::IrError;
    use serde_json::{json, Value};

    fn parse(line: &str) -> Value {
        assert!(!line.contains('\n'), "one line: {line}");
        serde_json::from_str(line).expect("valid JSON")
    }

    fn bind_error() -> PropsError {
        PropsError {
            code: "BIND-102",
            route: "/typed".into(),
            path: "value".into(),
            message: "TypeScript declares number, but Rust declares string".into(),
            typescript: Some(Box::new(PropsSource::new("pages/typed.tsx", 11, 5))),
            rust: Some(Box::new(PropsSource::new("src/pages.rs", 20, 9))),
        }
    }

    #[test]
    fn a_render_props_error_carries_route_path_and_both_locations() {
        let mut cause = bind_error();
        cause.code = "RENDER-402";
        cause.path = "rows[2].value".into();
        let error = RenderError::Props { cause };
        let parsed = parse(&error.to_json());
        assert_eq!(
            parsed,
            json!({
                "code": "RENDER-402",
                "family": "RENDER",
                "message": error.to_string(),
                "route": "/typed",
                "prop_path": "rows[2].value",
                "ts": {"file": "pages/typed.tsx", "line": 11, "col": 5},
                "rust": {"file": "src/pages.rs", "line": 20, "col": 9},
                "component_path": [],
                "errors": [],
            })
        );
        assert_eq!(serde_json::to_value(&error).unwrap(), parsed);
    }

    #[test]
    fn a_binding_error_nests_each_bind_refusal_with_both_locations() {
        let error = RenderError::Binding {
            route: "/typed".into(),
            errors: vec![bind_error()],
        };
        let parsed = parse(&error.to_json());
        assert_eq!(parsed["code"], "RENDER-405");
        assert_eq!(parsed["route"], "/typed");
        assert_eq!(parsed["message"], error.to_string());
        assert_eq!(parsed["ts"], Value::Null);
        let nested = &parsed["errors"][0];
        assert_eq!(nested["code"], "BIND-102");
        assert_eq!(nested["family"], "BIND");
        assert_eq!(nested["prop_path"], "value");
        assert_eq!(
            nested["ts"],
            json!({"file": "pages/typed.tsx", "line": 11, "col": 5})
        );
        assert_eq!(
            nested["rust"],
            json!({"file": "src/pages.rs", "line": 20, "col": 9})
        );
        assert_eq!(parsed["errors"].as_array().unwrap().len(), 1);
    }

    #[test]
    fn a_walk_error_carries_its_component_path_and_no_locations() {
        let error = RenderError::Budget {
            route: "/list".into(),
            component_path: vec!["Shell".into(), "Rows".into()],
            counts: RenderCounts::default(),
            cause: IrError::ListBudgetExceeded { max: 10 },
        };
        let parsed = parse(&error.to_json());
        assert_eq!(
            parsed,
            json!({
                "code": "RENDER-302",
                "family": "RENDER",
                "message": error.to_string(),
                "route": "/list",
                "prop_path": null,
                "ts": null,
                "rust": null,
                "component_path": ["Shell", "Rows"],
                "errors": [],
            })
        );
    }

    #[test]
    fn a_load_error_carries_route_and_ir_file() {
        let error = IrLoadError {
            route: "/".into(),
            ir_file: "home.ir".into(),
            reason: "LOAD-102 bad signature: expected FMIR v3 signature".into(),
        };
        let parsed = parse(&error.to_json());
        assert_eq!(
            parsed,
            json!({
                "code": "LOAD-102",
                "family": "LOAD",
                "message": error.to_string(),
                "route": "/",
                "prop_path": null,
                "ts": null,
                "rust": null,
                "ir_file": "home.ir",
            })
        );
        let uncoded = IrLoadError {
            reason: "made by hand".into(),
            ..error
        };
        let parsed = parse(&uncoded.to_json());
        assert_eq!(
            (&parsed["code"], &parsed["family"]),
            (&Value::Null, &Value::Null)
        );
    }

    #[test]
    fn a_head_link_error_carries_rel_and_href() {
        let error = HeadLink::new("icon", "javascript:alert(1)").expect_err("a script URL");
        let parsed = parse(&error.to_json());
        assert_eq!(
            parsed,
            json!({
                "code": "HEAD-103",
                "family": "HEAD",
                "message": error.to_string(),
                "route": null,
                "prop_path": null,
                "ts": null,
                "rust": null,
                "rel": "icon",
                "href": "javascript:alert(1)",
            })
        );
    }

    #[test]
    fn a_frame_error_has_the_core_fields() {
        let error = FrameError::new("FRAME-202", "no header value".into());
        let parsed = parse(&error.to_json());
        assert_eq!(
            parsed,
            json!({
                "code": "FRAME-202",
                "family": "FRAME",
                "message": error.to_string(),
                "route": null,
                "prop_path": null,
                "ts": null,
                "rust": null,
            })
        );
    }
}
