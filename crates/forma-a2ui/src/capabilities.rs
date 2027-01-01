//! What a page says it can draw, and the catalogs a server then draws with.

use std::fmt;
use std::sync::Arc;
use std::time::SystemTime;

use serde_json::Value;

use crate::catalog::Catalog;
use crate::types::{
    AgentCapabilities, AgentCapabilitiesV1_0, ErrorCode, RendererCapabilities,
    RendererCapabilitiesV1_0,
};
use crate::PROTOCOL_VERSION;

/// The page's capabilities in the metadata of a transport.
pub(crate) const RENDERER_CAPABILITIES: &str = "a2uiRendererCapabilities";

/// The catalogs a server draws with, in its own order of preference.
///
/// A published catalog never changes: another content is another id. A page names the ids it was
/// built with, and pages are cached, so a server that gains a version keeps the one before it for a
/// while. How long is the application's to say.
///
/// ```
/// use std::sync::Arc;
/// use std::time::{Duration, SystemTime};
///
/// use forma_a2ui::{Catalog, ServedCatalogs};
/// use serde_json::json;
///
/// let version = |id: &str| {
///     Catalog::from_json(&json!({ "protocolVersion": "1.0", "catalogId": id, "components": {} })).map(Arc::new)
/// };
/// let released = SystemTime::now();
/// let served = ServedCatalogs::new(vec![version("https://example.com/notes/v2/catalog.json")?])
///     .older(version("https://example.com/notes/v1/catalog.json")?, released + Duration::from_secs(30 * 86_400));
///
/// let page = json!({ "1.0": { "supportedCatalogIds": ["https://example.com/notes/v1/catalog.json"] } });
/// let agreed = served.agree(Some(&page), SystemTime::now())?;
/// assert_eq!(agreed[0].id(), "https://example.com/notes/v1/catalog.json");
/// # Ok::<(), Box<dyn std::error::Error>>(())
/// ```
#[derive(Debug, Clone, Default)]
pub struct ServedCatalogs {
    current: Vec<Arc<Catalog>>,
    older: Vec<(Arc<Catalog>, SystemTime)>,
}

impl ServedCatalogs {
    /// The catalogs the server draws with today, preferred first.
    #[must_use]
    pub fn new(current: Vec<Arc<Catalog>>) -> Self {
        Self {
            current,
            older: Vec::new(),
        }
    }

    /// Also serves an older version until a moment, to the pages that name it and to no other.
    #[must_use]
    pub fn older(mut self, catalog: Arc<Catalog>, until: SystemTime) -> Self {
        self.older.push((catalog, until));
        self
    }

    /// The catalogs that a page and this server both have, in the page's order of preference. Create
    /// a surface with the first one.
    ///
    /// `capabilities` is the page's `a2uiRendererCapabilities` as it arrived. A page that sent none
    /// has stated no preference and gets the current catalogs. A catalog that the page describes
    /// itself, under `inlineCatalogs`, is never read.
    ///
    /// # Errors
    ///
    /// `CATALOG_NOT_FOUND` when the two have no catalog in common, `VALIDATION_FAILED` when the
    /// capabilities have no entry for this protocol version, and `CATALOG_ERROR` when they or the
    /// entry have another form than the standard's. Upstream's suites draw the line there.
    pub fn agree(
        &self,
        capabilities: Option<&Value>,
        now: SystemTime,
    ) -> Result<Vec<Arc<Catalog>>, CapabilitiesError> {
        let Some(capabilities) = capabilities else {
            return Ok(self.current.clone());
        };
        let named = supported(capabilities)?;

        let mut agreed: Vec<Arc<Catalog>> = Vec::new();
        for id in &named {
            if agreed.iter().any(|catalog| catalog.id() == *id) {
                continue;
            }
            let open = self.older.iter().filter(|(_, until)| now < *until);
            let mut served = self.current.iter().chain(open.map(|(catalog, _)| catalog));
            agreed.extend(served.find(|catalog| catalog.id() == *id).cloned());
        }
        if agreed.is_empty() {
            return Err(self.nothing_in_common(&named));
        }
        Ok(agreed)
    }

    /// What this server says about itself as an agent: the catalogs it draws with, and that it takes none
    /// that a page describes. AG-UI has no message for it. An application may publish it, as under `custom` in
    /// its AG-UI capabilities.
    #[must_use]
    pub fn agent_capabilities(&self, now: SystemTime) -> AgentCapabilities {
        let older = self.older.iter().filter(|(_, until)| now < *until);
        let served = self.current.iter().chain(older.map(|(catalog, _)| catalog));
        AgentCapabilities {
            v1_0: AgentCapabilitiesV1_0 {
                supported_catalog_ids: Some(
                    served.map(|catalog| catalog.id().to_owned()).collect(),
                ),
                accepts_inline_catalogs: Some(false),
                ..Default::default()
            },
            ..Default::default()
        }
    }

    /// Names only ids that the server knows: what else the page wrote stays out of the logs.
    fn nothing_in_common(&self, named: &[&str]) -> CapabilitiesError {
        let ended = self.older.iter().map(|(catalog, _)| catalog.id());
        let ended: Vec<&str> = ended.filter(|id| named.contains(id)).collect();
        let page = match (ended.as_slice(), named.len()) {
            ([], 0) => "the page names no catalog".to_owned(),
            ([], count) => format!("the page names {count} and this server has none of them"),
            (ended, _) => format!("the page names {}, no longer served", quoted(ended)),
        };
        let current: Vec<&str> = self.current.iter().map(|catalog| catalog.id()).collect();
        let server = match current.as_slice() {
            [] => "This server has no catalog".to_owned(),
            current => format!("This server draws with {}", quoted(current)),
        };
        CapabilitiesError {
            code: ErrorCode::CatalogNotFound,
            path: format!("/{PROTOCOL_VERSION}/supportedCatalogIds"),
            message: format!("{page}. {server}"),
        }
    }
}

fn quoted(ids: &[&str]) -> String {
    let ids: Vec<String> = ids.iter().map(|id| format!("{id:?}")).collect();
    ids.join(", ")
}

/// What a page declares in the metadata of a transport, or `None` when it declares nothing.
///
/// It is strict, as upstream's reader is: a property that this version does not know is an error. To choose a
/// catalog, [`ServedCatalogs::agree`] is enough, and it also serves a page that is newer than this server.
/// `inline_catalogs` is always `None`: a catalog that a page describes itself is never read.
///
/// # Errors
///
/// `CATALOG_ERROR` when the capabilities have another form than the standard's, and `VALIDATION_FAILED` when they
/// have no entry for this protocol version.
pub fn read_renderer_capabilities(
    metadata: &Value,
) -> Result<Option<RendererCapabilities>, CapabilitiesError> {
    let declared = metadata.get(RENDERER_CAPABILITIES);
    let Some(capabilities) = declared.filter(|declared| !declared.is_null()) else {
        return Ok(None);
    };
    let ids = supported(capabilities)?;
    let known = |name: &String| ["supportedCatalogIds", "inlineCatalogs"].contains(&name.as_str());
    let own = capabilities
        .get(PROTOCOL_VERSION)
        .and_then(Value::as_object);
    if !own.is_some_and(|own| own.keys().all(known)) {
        return Err(CapabilitiesError {
            code: ErrorCode::CatalogError,
            path: format!("/{PROTOCOL_VERSION}"),
            message: "has a property that the standard does not describe".to_owned(),
        });
    }
    Ok(Some(RendererCapabilities {
        v1_0: RendererCapabilitiesV1_0 {
            supported_catalog_ids: ids.into_iter().map(str::to_owned).collect(),
            inline_catalogs: None,
        },
        ..Default::default()
    }))
}

/// The ids in `supportedCatalogIds`.
fn supported(capabilities: &Value) -> Result<Vec<&str>, CapabilitiesError> {
    let malformed = |path: String, message: &str| CapabilitiesError {
        code: ErrorCode::CatalogError,
        path,
        message: message.to_owned(),
    };
    let versions = capabilities
        .as_object()
        .ok_or_else(|| malformed(String::new(), "the capabilities are no object"))?;
    let entry = format!("/{PROTOCOL_VERSION}");
    let own = versions
        .get(PROTOCOL_VERSION)
        .ok_or_else(|| CapabilitiesError {
            code: ErrorCode::ValidationFailed,
            path: entry.clone(),
            message: "is missing: the capabilities are given for each protocol version".to_owned(),
        })?
        .as_object()
        .ok_or_else(|| malformed(entry.clone(), "is no object"))?;
    if own
        .get("inlineCatalogs")
        .is_some_and(|inline| !inline.is_array())
    {
        return Err(malformed(
            format!("{entry}/inlineCatalogs"),
            "is not a list",
        ));
    }
    let path = format!("{entry}/supportedCatalogIds");
    let ids = own
        .get("supportedCatalogIds")
        .and_then(Value::as_array)
        .ok_or_else(|| malformed(path.clone(), "is missing or no list"))?;
    ids.iter()
        .enumerate()
        .map(|(index, id)| {
            id.as_str()
                .ok_or_else(|| malformed(format!("{path}/{index}"), "is not a text"))
        })
        .collect()
}

/// Why no catalog was chosen for a page.
#[derive(Debug, Clone, PartialEq, Eq)]
#[non_exhaustive]
pub struct CapabilitiesError {
    /// The standard's code.
    pub code: ErrorCode,
    /// A JSON Pointer into the capabilities, empty for the whole.
    pub path: String,
    /// What is wrong there.
    pub message: String,
}

impl fmt::Display for CapabilitiesError {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        if self.path.is_empty() {
            return formatter.write_str(&self.message);
        }
        write!(formatter, "{} {}", self.path, self.message)
    }
}

impl std::error::Error for CapabilitiesError {}
