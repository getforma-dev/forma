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
    /// The catalogs the server draws with today, preferred first. Over AG-UI the first is also the only one that a page
    /// which names no catalogs is taken to have, so put the Basic Catalog first where renderers of others are served.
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
    /// has stated no preference and gets the current catalogs, as the standard has it. It may be
    /// unable to draw some of them, so over AG-UI `PageRequest::read` gives such a page the first
    /// one alone. A catalog that the page describes itself, under `inlineCatalogs`, is never read.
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

    /// A catalog of this server that the page has in another version, and in none that is served now: the page is of
    /// another release than the server, and cannot draw what the server draws with that catalog. A page that does not
    /// name the catalog in any version is none: it may have been built without it.
    ///
    /// The error names the ids that this server draws with and, of what the page wrote, only a version that is short.
    /// The list is the page's and may be as long as a request, so it is read once for each catalog of the server.
    #[cfg(feature = "conversation")]
    pub(crate) fn other_release(
        &self,
        capabilities: Option<&Value>,
        now: SystemTime,
    ) -> Option<CapabilitiesError> {
        let named = supported(capabilities?).ok()?;
        let open = self.older.iter().filter(|(_, until)| now < *until);
        let served = self.current.iter().chain(open.map(|(catalog, _)| catalog));
        let served: Vec<&str> = served.map(|catalog| catalog.id()).collect();
        served.iter().find_map(|id| {
            let (name, _) = name_of(id)?;
            let same = |id: &&&str| version_of(id, name).is_some();
            let own: Vec<&str> = served.iter().filter(same).copied().collect();
            if named.iter().any(|id| own.contains(id)) {
                return None;
            }
            let version = match named.iter().find_map(|id| version_of(id, name))? {
                short if short.len() <= 16 => format!("the version {short:?}"),
                _ => "another version".to_owned(),
            };
            Some(CapabilitiesError {
                code: ErrorCode::CatalogNotFound,
                path: format!("/{PROTOCOL_VERSION}/supportedCatalogIds"),
                message: format!(
                    "the page has {version} of a catalog, and this server draws with {}. The page is of another release, and was told to load again",
                    quoted(&own)
                ),
            })
        })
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

/// The name of a catalog and its version, as its id has them: the version is the last part of the address that reads
/// `v1`, or `v1_0` as upstream writes it, and the name is the id around it. An id without such a part has no version,
/// and no other version of it is known. The build reads an id in the same way when it keeps a released catalog
/// (`versionOf` in `build/published.ts` of `@getforma/a2ui`).
#[cfg(feature = "conversation")]
fn name_of(id: &str) -> Option<((&str, &str), &str)> {
    let is_number =
        |number: &str| !number.is_empty() && number.bytes().all(|byte| byte.is_ascii_digit());
    let is_version = |part: &str| {
        part.strip_prefix('v')
            .is_some_and(|rest| rest.split('_').all(is_number))
    };
    let mut end = id.len();
    // Not the first part: a version stands behind a slash.
    while let Some(slash) = id[..end].rfind('/') {
        let part = &id[slash + 1..end];
        if is_version(part) {
            return Some(((&id[..slash], &id[end..]), part));
        }
        end = slash;
    }
    None
}

/// The version in an id, if it is one of the catalog with this name.
#[cfg(feature = "conversation")]
fn version_of<'a>(id: &'a str, name: (&str, &str)) -> Option<&'a str> {
    let (its, version) = name_of(id)?;
    (its == name).then_some(version)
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

#[cfg(all(test, feature = "conversation"))]
mod tests {
    use std::sync::Arc;
    use std::time::{Duration, Instant, SystemTime};

    use serde_json::{json, Value};

    use super::{name_of, ServedCatalogs};
    use crate::catalog::Catalog;

    fn club(version: &str) -> String {
        format!("https://example.com/catalogs/club/{version}/catalog.json")
    }

    fn served(ids: &[String]) -> ServedCatalogs {
        let catalog = |id: &String| {
            let document = json!({ "protocolVersion": "1.0", "catalogId": id, "components": {} });
            Arc::new(Catalog::from_json(&document).expect("a catalog"))
        };
        ServedCatalogs::new(ids.iter().map(catalog).collect())
    }

    fn naming(ids: &[String]) -> Value {
        json!({ "1.0": { "supportedCatalogIds": ids } })
    }

    /// A page writes the list, and nothing but the size of a request bounds it. To compare each of its ids with all
    /// others takes half a minute here, and one pass a part of a second.
    #[test]
    fn a_page_that_names_a_catalog_in_very_many_versions_is_read_in_one_pass() {
        let server = served(&["https://example.com/basic.json".to_owned(), club("v0")]);
        let mut ids: Vec<String> = (1..=40_000).map(|n| club(&format!("v{n}"))).collect();
        let began = Instant::now();
        let other = server.other_release(Some(&naming(&ids)), SystemTime::now());
        assert!(
            other.is_some(),
            "the page has every version but that of the server"
        );
        // The one that both have stands last.
        ids.push(club("v0"));
        let both = server.other_release(Some(&naming(&ids)), SystemTime::now());
        assert_eq!(both, None);
        assert!(
            began.elapsed() < Duration::from_secs(5),
            "{:?}",
            began.elapsed()
        );
    }

    /// Of what a page writes, a log gets a version that is short, and no more.
    #[test]
    fn a_version_of_any_length_stays_out_of_the_error_and_a_short_one_is_named() {
        let server = served(&[club("v2")]);
        let says = |version: &str| {
            let page = naming(&[club(version)]);
            let other = server.other_release(Some(&page), SystemTime::now());
            other.expect("another release").message
        };
        assert!(says("v1").starts_with("the page has the version \"v1\" of a catalog, and "));
        assert!(says("v2026_12_24_1530").contains("the version \"v2026_12_24_1530\""));
        let long = says(&format!("v{}", "1".repeat(500_000)));
        assert!(long.starts_with("the page has another version of a catalog, and this server"));
        assert!(
            long.contains(&club("v2")) && long.len() < 300,
            "{}",
            long.len()
        );
        assert!(says("v2026_12_24_15301").starts_with("the page has another version"));
    }

    /// What the build takes as the version of an id, and no more: `packages/a2ui/tests/build/published.test.ts`.
    #[test]
    fn the_name_of_a_catalog_is_its_id_without_the_last_part_that_is_a_version() {
        let club = "https://example.com/catalogs/club/v1/catalog.json";
        assert_eq!(
            name_of(club),
            Some((("https://example.com/catalogs/club", "/catalog.json"), "v1"))
        );
        assert_eq!(
            name_of(&club.replace("v1", "v12")).map(|(name, _)| name),
            name_of(club).map(|(name, _)| name)
        );
        // As upstream writes it, and at the end of an address.
        let basic = "https://a2ui.org/specification/v1_0/basic_catalog.json";
        assert_eq!(name_of(basic).map(|(_, version)| version), Some("v1_0"));
        assert_eq!(
            name_of("https://example.com/club/v3"),
            Some((("https://example.com/club", ""), "v3"))
        );
        // The last such part is the version, and the one before it belongs to the name.
        assert_eq!(
            name_of("https://example.com/v1/club/v2/c.json").map(|(_, version)| version),
            Some("v2")
        );
        assert_ne!(
            name_of("https://example.com/v1/club/v2/c.json").map(|(name, _)| name),
            name_of("https://example.com/v2/club/v2/c.json").map(|(name, _)| name)
        );
        // No version: a word that only begins like one, a part without a number, a number without the letter, and no slash before it.
        for id in [
            "https://example.com/club/version1/c.json",
            "https://example.com/club/v/c.json",
            "https://example.com/club/1/c.json",
            "https://example.com/club/v1_/c.json",
            "https://example.com/club/v_1/c.json",
            "https://example.com/club/V1/c.json",
            "v1",
            "club-v1.json",
            "",
        ] {
            assert_eq!(name_of(id), None, "{id}");
        }
    }
}
