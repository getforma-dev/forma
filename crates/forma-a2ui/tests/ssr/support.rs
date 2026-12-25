//! What the tests of the server's HTML share: the catalogs with their built views, and ways to read the HTML.

use std::path::PathBuf;
use std::sync::Arc;

use forma_a2ui::ssr::{render, Page, RenderError, Views};
use forma_a2ui::{Catalog, Surface};
use serde_json::{json, Value};

pub(crate) const BASIC: &str = "https://a2ui.org/specification/v1_0/catalogs/basic/catalog.json";
pub(crate) const REPORTS: &str = "https://example.com/catalogs/reports/v1/catalog.json";
/// What `@getforma/build` writes for the Basic Catalog and for the example catalog of the package's tests.
const BUILT: &str = "crates/forma-server/tests/fixtures/catalog-views";

pub(crate) fn root() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../..")
}

pub(crate) fn json_of(path: &str) -> Value {
    let text = std::fs::read_to_string(root().join(path))
        .unwrap_or_else(|error| panic!("{path}: {error}"));
    serde_json::from_str(&text).unwrap_or_else(|error| panic!("{path}: {error}"))
}

pub(crate) fn basic_document() -> Value {
    json_of("spec/vendor/a2ui/upstream/catalogs/basic/v1/catalog.json")
}

pub(crate) fn reports_document() -> Value {
    json_of("packages/a2ui/tests/fixtures/reports/generated/catalog.json")
}

/// The notes for the server and the compiled views of a catalog, as the build's manifest names them.
pub(crate) fn built(catalog_id: &str) -> (Value, Vec<(String, Vec<u8>)>) {
    let manifest = json_of(&format!("{BUILT}/manifest.json"));
    let listed = &manifest["catalogs"][catalog_id];
    let files = listed["views"]
        .as_object()
        .expect("the views of a catalog")
        .iter();
    let modules = files.map(|(name, file)| {
        let file = root().join(BUILT).join(file.as_str().expect("a file"));
        (name.clone(), std::fs::read(file).expect("a compiled view"))
    });
    (listed["server"].clone(), modules.collect())
}

pub(crate) fn views_of(document: &Value) -> (Arc<Catalog>, Views) {
    let catalog = Arc::new(Catalog::from_json(document).expect("a catalog"));
    let (server, modules) = built(catalog.id());
    let views = Views::new(Arc::clone(&catalog), &server, modules);
    (
        catalog,
        views.unwrap_or_else(|errors| panic!("{errors:#?}")),
    )
}

/// The Basic Catalog and the example catalog of an application, each with its views.
pub(crate) struct Stage {
    pub(crate) catalogs: Vec<Arc<Catalog>>,
    pub(crate) views: Vec<Views>,
}

impl Stage {
    pub(crate) fn new() -> Self {
        let (basic, basic_views) = views_of(&basic_document());
        let (reports, report_views) = views_of(&reports_document());
        Self {
            catalogs: vec![basic, reports],
            views: vec![basic_views, report_views],
        }
    }

    /// A surface of these components, each as `(id, type, settings)`, with this data.
    pub(crate) fn surface(&self, components: &[(&str, &str, Value)], data: Value) -> Surface {
        self.surface_called("s", components, data)
    }

    pub(crate) fn surface_called(
        &self,
        id: &str,
        components: &[(&str, &str, Value)],
        data: Value,
    ) -> Surface {
        let mut surface = Surface::new(id, &self.catalogs).expect("a surface");
        for (id, name, settings) in components {
            let added = surface.component(id, name, settings.clone());
            if let Err(problems) = added {
                panic!("{id}: {problems:#?}");
            }
        }
        if data != json!({}) {
            surface.data("/", data).expect("data");
        }
        surface
    }

    pub(crate) fn render(&self, surface: &Surface) -> Result<String, RenderError> {
        render(surface, &self.views, &page()).map(|html| html.as_str().to_owned())
    }

    /// The HTML of these components.
    pub(crate) fn draw(&self, components: &[(&str, &str, Value)], data: Value) -> String {
        let surface = self.surface(components, data);
        self.render(&surface)
            .unwrap_or_else(|error| panic!("{error}"))
    }
}

pub(crate) fn page() -> Page {
    Page {
        locale: "en-US".to_owned(),
        time_zone: Some("UTC".to_owned()),
        media_origins: vec![
            "https://media.example/".to_owned(),
            "https://shop.example".to_owned(),
        ],
        label: "Assistant".to_owned(),
        address: Some("https://shop.example/orders/42".to_owned()),
    }
}

const BLOCK: &str = r#"<script type="application/json">"#;

/// The components of a surface's HTML, without its frame and its block.
pub(crate) fn tree_of(html: &str) -> &str {
    let start = html
        .find(r#"overflow-clip-margin: 4px;">"#)
        .expect("the content box")
        + 28;
    let end = html
        .rfind(&format!("</div>{BLOCK}"))
        .expect("the block follows the content");
    &html[start..end]
}

/// The block of a surface's HTML, as it stands there.
pub(crate) fn block_text(html: &str) -> &str {
    let start = html.rfind(BLOCK).expect("a block") + BLOCK.len();
    let end = html
        .rfind("</script></section>")
        .expect("the block ends the frame");
    &html[start..end]
}

pub(crate) fn block_of(html: &str) -> Value {
    serde_json::from_str(block_text(html)).expect("the block is JSON")
}

/// One element as it is written: its name, and its attributes with their values as they stand in the HTML.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct Tag {
    pub(crate) name: String,
    pub(crate) attributes: Vec<(String, String)>,
}

impl Tag {
    pub(crate) fn get(&self, name: &str) -> Option<&str> {
        let found = self.attributes.iter().find(|(known, _)| known == name);
        found.map(|(_, value)| value.as_str())
    }
}

/// Every start tag of some HTML, in order. Comments, end tags and text are passed over. The walker escapes `<`, `>`
/// and `"` in every value, so what this reads as a tag is one.
pub(crate) fn tags_of(html: &str) -> Vec<Tag> {
    let mut tags = Vec::new();
    let mut rest = html;
    while let Some(at) = rest.find('<') {
        rest = &rest[at..];
        if let Some(after) = rest.strip_prefix("<!--") {
            rest = &after[after.find("-->").expect("a comment ends") + 3..];
            continue;
        }
        let end = rest.find('>').expect("a tag ends");
        let inside = &rest[1..end];
        rest = &rest[end + 1..];
        if inside.starts_with('/') {
            continue;
        }
        let (name, mut written) = inside.split_once(' ').unwrap_or((inside, ""));
        let mut attributes = Vec::new();
        while !written.trim_start().is_empty() {
            written = written.trim_start();
            let name_end = written.find(['=', ' ']).unwrap_or(written.len());
            // What a text made of a tag is no attribute, and must not be read for ever.
            assert!(name_end > 0, "not an attribute: {written:?}");
            let (attribute, after) = written.split_at(name_end);
            let value = match after.strip_prefix("=\"") {
                Some(quoted) => {
                    let close = quoted.find('"').expect("a value ends");
                    written = &quoted[close + 1..];
                    &quoted[..close]
                }
                None => {
                    written = after;
                    ""
                }
            };
            attributes.push((attribute.to_owned(), value.to_owned()));
        }
        tags.push(Tag {
            name: name.to_owned(),
            attributes,
        });
    }
    tags
}

/// The element of a component, by its id.
pub(crate) fn element<'t>(tags: &'t [Tag], id: &str) -> &'t Tag {
    let found = tags.iter().find(|tag| tag.get("data-a2ui-id") == Some(id));
    found.unwrap_or_else(|| panic!("no element of {id:?}"))
}

/// The keys of the components that are drawn, in the order of the HTML.
pub(crate) fn keys_of(html: &str) -> Vec<String> {
    let tags = tags_of(tree_of(html));
    let drawn = tags.iter().filter(|tag| tag.get("data-a2ui-id").is_some());
    drawn
        .filter_map(|tag| tag.get("data-forma-key").map(str::to_owned))
        .collect()
}

/// What a person reads: the text between the tags, without the marks and the spaces of no width.
pub(crate) fn words_of(html: &str) -> String {
    let mut words = String::new();
    let mut rest = html;
    while let Some(at) = rest.find('<') {
        words.push_str(&rest[..at]);
        rest = &rest[at..];
        let end = if rest.starts_with("<!--") {
            rest.find("-->").expect("a comment ends") + 3
        } else {
            words.push(' ');
            rest.find('>').expect("a tag ends") + 1
        };
        rest = &rest[end..];
    }
    words.push_str(rest);
    let plain = words
        .replace('\u{200b}', "")
        .replace("&lt;", "<")
        .replace("&gt;", ">")
        .replace("&amp;", "&");
    plain.split_whitespace().collect::<Vec<_>>().join(" ")
}
