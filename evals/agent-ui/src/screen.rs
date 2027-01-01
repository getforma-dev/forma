//! What a person finds on a surface: the words, and the controls with what they are called.
//!
//! It is read from the HTML that `forma_a2ui::ssr` writes, and not from the messages, so a valid answer
//! that shows nothing has nothing here either. A server writes what a page shows at first, and a person
//! can get to more than that. So the surface is laid open before it is drawn: `open.rs` says how. Three things
//! are not in that HTML:
//!
//! | In the surface | Here |
//! |---|---|
//! | The tabs themselves | From the HTML of the surface as it is |
//! | The message of a rule in `@checks` | Read when the rule fails now, or when a person can make it fail: it reads what a control writes |
//! | The value and the limits of a date field | As the component has them. A server leaves them to the page, which knows the time zone |
//! | The number of an item in an ordered list | Counted from the list's `start`: a browser draws it, and no text holds it |
//!
//! A `Table` and a `Figure` of the catalog "Forma Data" are read from the same HTML: the caption, the headings with
//! their units, each row by its name, and each cell and number as the data has it. A page then writes a number in the
//! person's language, so a check compares numbers and not their digits. Two things only a page says, and they are
//! written here in its English words: the sentence under a table that is cut, "200 of 12,400 rows", and the button
//! beside it, "Show more rows".

use std::collections::HashMap;
use std::sync::Arc;

use forma_a2ui::ssr::{render, Page, Views};
use forma_a2ui::{Catalog, Surface, Validator};
use serde_json::{json, Map, Value};
use unicode_ident::is_xid_continue;

use super::corpus::{json_of, root, Corpus};
use super::format;
use super::open::Open;

/// The catalogs with the views that a build compiled for them.
pub struct Stage {
    catalogs: Vec<Arc<Catalog>>,
    views: Vec<Views>,
}

impl Stage {
    pub fn new(corpus: &Corpus) -> Self {
        let catalog = |name: &str| corpus.kit_named(name).catalog().clone();
        let both = corpus.kit_named("basic+data").whole.catalogs();
        let built = [
            (
                catalog("basic"),
                "crates/forma-server/tests/fixtures/catalog-views",
            ),
            (catalog("workshop"), "evals/agent-ui/views"),
            (
                both[1].clone(),
                "crates/forma-a2ui/tests/fixtures/data-catalog",
            ),
        ];
        let mut stage = Self {
            catalogs: Vec::new(),
            views: Vec::new(),
        };
        for (catalog, folder) in built {
            let listed = &json_of(&format!("{folder}/manifest.json"))["catalogs"][catalog.id()];
            let files = listed["views"].as_object().expect("the views of a catalog");
            let modules = files.iter().map(|(name, file)| {
                let file = root().join(folder).join(file.as_str().expect("a file"));
                (name.clone(), std::fs::read(file).expect("a compiled view"))
            });
            let views = Views::new(catalog.clone(), &listed["server"], modules.collect());
            stage
                .views
                .push(views.unwrap_or_else(|errors| panic!("{errors:#?}")));
            stage.catalogs.push(catalog);
        }
        stage
    }

    /// Whether the views of this catalog are here.
    fn has(&self, id: &str) -> Result<(), String> {
        let found = self.catalogs.iter().any(|catalog| catalog.id() == id);
        found
            .then_some(())
            .ok_or_else(|| format!("no views of the catalog {id}"))
    }

    fn html(&self, create: &Value) -> Result<String, String> {
        let page = Page {
            locale: "en-US".to_owned(),
            time_zone: Some("UTC".to_owned()),
            media_origins: vec!["https://example.com".to_owned()],
            label: "Assistant".to_owned(),
            address: Some("https://example.com/screen".to_owned()),
        };
        let surface = Surface::from_messages(std::slice::from_ref(create), &self.catalogs)
            .map_err(|problems| problems[0].to_string())?;
        let html = render(&surface, &self.views, &page).map_err(|error| error.to_string())?;
        Ok(html.as_str().to_owned())
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Kind {
    Button,
    Tab,
    Field,
    Switch,
    Choice,
    Slider,
    Date,
    Picture,
}

impl Kind {
    /// Whether it takes what a person enters.
    pub fn is_input(self) -> bool {
        !matches!(self, Self::Button | Self::Tab | Self::Picture)
    }
}

/// Something on the screen that a person uses, or a picture.
#[derive(Debug, Clone)]
pub struct Control {
    pub kind: Kind,
    /// What it is called: its own words for a button, its label for the rest, its address for a picture.
    pub name: String,
    /// The component that drew it.
    pub component: Option<String>,
    /// A button that cannot be pressed now.
    pub off: bool,
    /// What it shows: `on` or `off`, the chosen options, the number, the text.
    pub value: Vec<String>,
    pub options: Vec<String>,
    pub least: String,
    pub most: String,
}

/// A table as a person finds it.
#[derive(Debug, Clone)]
pub struct Table {
    /// Its caption.
    pub title: String,
    /// Each heading, with its unit as the data has it: `("Revenue", "EUR")`.
    pub columns: Vec<(String, String)>,
    /// Each row: its name, and a cell for each column after the first. A cell without a value is empty.
    pub rows: Vec<(String, Vec<String>)>,
    /// What stands under a table that is cut: "200 of 12,400 rows". Empty under one that is whole.
    pub count: String,
    /// The component that drew it.
    pub component: Option<String>,
}

/// One number with its name, as a person finds it.
#[derive(Debug, Clone)]
pub struct Figure {
    pub label: String,
    /// The number as the data has it, or the application's own text of it.
    pub shows: String,
    pub unit: String,
    /// The number of the period before, when the data has one.
    pub before: Option<String>,
    pub component: Option<String>,
}

/// A surface as a person finds it.
pub struct Screen {
    /// Every word on it.
    pub text: String,
    pub controls: Vec<Control>,
    pub tables: Vec<Table>,
    pub figures: Vec<Figure>,
    components: HashMap<String, Value>,
    open: Open,
}

impl Screen {
    /// Reads the surface `id` of a page. `Err` says why a server cannot draw it.
    pub fn read(page: &Validator, id: &str, stage: &Stage) -> Result<Self, String> {
        let surface = page.surface(id).ok_or("the page has no such surface")?;
        let mut ids: Vec<&str> = surface.component_ids().collect();
        // The root first, as a server sends it. The rest in a fixed order.
        ids.sort_unstable_by_key(|id| (*id != "root", *id));
        let components: Vec<Value> = ids
            .iter()
            .filter_map(|id| surface.component(id).cloned())
            .collect();
        let components = reached(components);
        stage.has(surface.catalog_id().unwrap_or_default())?;
        let open = Open::of(surface, &stage.catalogs);
        let create = |components: &[Value]| {
            let mut body = json!({ "surfaceId": id, "catalogId": surface.catalog_id(), "components": components });
            let data = surface.data();
            if data != json!({}) {
                body["dataModel"] = data;
            }
            json!({ "version": "1.0", "createSurface": body })
        };
        let as_it_is = stage.html(&create(&components))?;
        let html = stage.html(&create(&open.components))?;
        let (mut controls, mut words) = (Vec::new(), Vec::new());
        let tree = parse(tree_of(&html));
        collect(&tree, &Around::default(), &mut controls, &mut words);
        let (mut tables, mut figures) = (Vec::new(), Vec::new());
        data_in(&tree, None, &mut tables, &mut figures);
        let inputs = controls.iter().filter(|control| control.kind.is_input());
        let inputs: Vec<&str> = inputs
            .filter_map(|control| control.component.as_deref())
            .collect();
        words.extend(open.said(&inputs));
        let components = open.components.iter().filter_map(|component| {
            Some((component["id"].as_str()?.to_owned(), component.clone()))
        });
        let mut screen = Self {
            text: words.join(" "),
            controls,
            tables,
            figures,
            components: components.collect(),
            open,
        };
        // A server leaves the value and the limits of a date field to the page, which knows the time zone.
        for control in screen
            .controls
            .iter_mut()
            .filter(|control| control.kind == Kind::Date)
        {
            let component = control
                .component
                .as_ref()
                .and_then(|id| screen.components.get(id));
            let setting = |name: &str| {
                let setting = component.and_then(|component| component.get(name))?;
                screen.open.value(setting).as_str().map(str::to_owned)
            };
            control.least = setting("min").unwrap_or_default();
            control.most = setting("max").unwrap_or_default();
            control.value = setting("value").into_iter().collect();
        }
        // The tabs are not in the surface that was laid open.
        let mut closed = Vec::new();
        collect(
            &parse(tree_of(&as_it_is)),
            &Around::default(),
            &mut closed,
            &mut Vec::new(),
        );
        screen.controls.extend(
            closed
                .into_iter()
                .filter(|control| control.kind == Kind::Tab),
        );
        Ok(screen)
    }

    /// The path that a setting of a component is bound to, if it is bound.
    pub fn bound(&self, component: Option<&str>, setting: &str) -> Option<&str> {
        let component = self.components.get(component?)?;
        component.get(setting)?.get("@path")?.as_str()
    }

    /// What a press of this control sends: the name of each event with its context, as the data has it now. An
    /// address that it opens has no name, and its context is the address. A call of any other function does nothing
    /// that a person or the application sees, and an address that a page refuses opens nothing.
    pub fn sends(&self, control: &Control) -> Vec<(String, Map<String, Value>)> {
        let component = control
            .component
            .as_ref()
            .and_then(|id| self.components.get(id));
        let settings = component.and_then(Value::as_object).into_iter().flatten();
        let mut sent = Vec::new();
        for (_, setting) in settings {
            let call = &setting["functionCall"];
            if call["@call"] == "openUrl" {
                let address = self.open.value(&call["args"]["url"]);
                if address.as_str().is_some_and(opens) {
                    sent.push((String::new(), Map::from_iter([("url".to_owned(), address)])));
                }
            }
            let event = &setting["event"];
            let context = event["context"].as_object().into_iter().flatten();
            let context = context.map(|(key, value)| (key.clone(), self.open.value(value)));
            if let Some(name) = event["name"].as_str().filter(|name| !name.is_empty()) {
                sent.push((name.to_owned(), context.collect()));
            }
        }
        sent
    }
}

/// Whether a page opens an address: `addressToOpen` of `packages/a2ui/src/engine/address.ts`. `addresses.json` holds the
/// two together. The page writes an e-mail anew before it opens it. Whether it opens does not depend on how that is
/// written, so it is not written here. The page also refuses a host that its browser cannot read. In a recipient the two
/// differ on rare characters, both ways: only the page takes an enclosing mark, and only this a Roman numeral sign.
pub fn opens(url: &str) -> bool {
    let hidden = |one: char| {
        one.is_whitespace()
            || one.is_control()
            || one == '\\'
            || matches!(one, '\u{ad}' | '\u{200b}'..='\u{200f}' | '\u{202a}'..='\u{202e}' | '\u{2060}'..='\u{206f}' | '\u{fe00}'..='\u{fe0f}' | '\u{feff}')
    };
    let lower = url.to_ascii_lowercase();
    let Some((scheme, rest)) = lower.split_once(':') else {
        return false;
    };
    match scheme {
        "http" | "https" if !rest.contains(hidden) => {
            let host = rest.strip_prefix("//");
            let host = host.and_then(|rest| rest.split(['/', '?', '#']).next());
            host.is_some_and(|host| {
                !host.is_empty() && !host.starts_with(':') && !host.contains('@')
            })
        }
        "mailto" => {
            let (recipients, fields) = match rest.split_once('?') {
                Some((recipients, fields)) => (recipients, Some(fields)),
                None => (rest, None),
            };
            // Letters, their marks and digits of any script, and these signs.
            let made_of = |text: &str, signs: &str| {
                let fits = |one| signs.contains(one) || (is_xid_continue(one) && one != '_');
                !text.is_empty() && !text.contains(hidden) && text.chars().all(fits)
            };
            let is_person = |one: &str| {
                let parts = one.split_once('@');
                parts.is_some_and(|(name, host)| made_of(name, "._+-") && made_of(host, ".-"))
            };
            let has_text = |field: &str| {
                let (name, value) = field.split_once('=').unwrap_or((field, ""));
                let name = percent_decoded(name)?.to_ascii_lowercase();
                let is_allowed =
                    |one: char| !one.is_control() || (name == "body" && matches!(one, '\r' | '\n'));
                let is_text = percent_decoded(value)?.chars().all(is_allowed);
                (is_text && ["subject", "body"].contains(&name.as_str())).then_some(name)
            };
            // An empty field is dropped, and one without a `=` is empty text.
            let names = fields.map(|fields| {
                let fields = fields.split('&').filter(|field| !field.is_empty());
                fields.map(has_text).collect::<Option<Vec<_>>>()
            });
            let each_once = |names: Option<Vec<String>>| {
                names.is_some_and(|names| {
                    names.len() == 1 || (names.len() == 2 && names[0] != names[1])
                })
            };
            (recipients.is_empty() || recipients.split(',').all(is_person))
                && names.is_none_or(each_once)
        }
        "tel" => {
            let number = rest.strip_prefix('+').unwrap_or(rest);
            let is_digit = |one: char| one.is_ascii_digit();
            number.contains(is_digit)
                && number
                    .chars()
                    .all(|one| is_digit(one) || "().-".contains(one))
        }
        _ => false,
    }
}

/// What `decodeURIComponent` makes of a text. `None` for an escape that is none, and for bytes that are no UTF-8.
fn percent_decoded(text: &str) -> Option<String> {
    let mut pieces = text.split('%');
    let mut bytes = pieces.next()?.as_bytes().to_vec();
    for piece in pieces {
        let code = piece.get(..2)?;
        // `from_str_radix` alone would take a plus sign.
        if !code.bytes().all(|digit| digit.is_ascii_hexdigit()) {
            return None;
        }
        bytes.push(u8::from_str_radix(code, 16).ok()?);
        bytes.extend_from_slice(&piece.as_bytes()[2..]);
    }
    String::from_utf8(bytes).ok()
}

/// The components that the root reaches. An update can leave one behind, because no message deletes a
/// component: a page does not draw it, and `render` refuses a surface that still holds it.
fn reached(components: Vec<Value>) -> Vec<Value> {
    fn names(value: &Value, into: &mut Vec<String>) {
        match value {
            Value::String(text) => into.push(text.clone()),
            Value::Array(items) => items.iter().for_each(|item| names(item, into)),
            Value::Object(members) => members.values().for_each(|member| names(member, into)),
            _ => {}
        }
    }
    let id = |component: &Value| component["id"].as_str().unwrap_or_default().to_owned();
    let mut found = vec!["root".to_owned()];
    let mut next = 0;
    while let Some(from) = found.get(next).cloned() {
        next += 1;
        let mut named = Vec::new();
        // Any text that is the id of a component counts: one too many is drawn rather than one too few.
        for component in components.iter().filter(|component| id(component) == from) {
            let settings = component.as_object().into_iter().flatten();
            settings
                .filter(|(name, _)| *name != "id")
                .for_each(|(_, setting)| names(setting, &mut named));
        }
        for name in named {
            if !found.contains(&name) && components.iter().any(|component| id(component) == name) {
                found.push(name);
            }
        }
    }
    components
        .into_iter()
        .filter(|component| found.contains(&id(component)))
        .collect()
}

/// The components in a surface's HTML, without its frame and the block beside it.
fn tree_of(html: &str) -> &str {
    let end = html.rfind(r#"<script type="application/json">"#);
    let html = &html[..end.unwrap_or(html.len())];
    let start = html.find(r#"<div class="a2ui-surface-content""#);
    &html[start.unwrap_or(0)..]
}

#[derive(Debug, Default)]
struct Element {
    name: String,
    attributes: Vec<(String, String)>,
    children: Vec<Node>,
}

#[derive(Debug)]
enum Node {
    Text(String),
    Element(Element),
}

impl Element {
    fn attribute(&self, name: &str) -> Option<&str> {
        let found = self.attributes.iter().find(|(known, _)| known == name);
        found.map(|(_, value)| value.as_str())
    }

    fn is(&self, name: &str, value: &str) -> bool {
        self.attribute(name) == Some(value)
    }

    /// The words in it that are part of its name.
    fn words(&self, into: &mut Vec<String>) {
        for child in &self.children {
            match child {
                Node::Text(text) => into.push(text.clone()),
                Node::Element(inner) if inner.is("aria-hidden", "true") => {}
                Node::Element(inner) => inner.words(into),
            }
        }
    }

    fn name_of(&self) -> String {
        let mut words: Vec<String> = self
            .attribute("aria-label")
            .map(str::to_owned)
            .into_iter()
            .collect();
        self.words(&mut words);
        words.join(" ")
    }
}

const VOID: [&str; 8] = ["br", "hr", "img", "input", "source", "track", "wbr", "col"];

/// The elements of HTML that a server wrote: every tag is closed, and every text is escaped.
fn parse(html: &str) -> Element {
    let mut open = vec![Element::default()];
    let mut rest = html;
    while let Some(at) = rest.find('<') {
        let text = decoded(&rest[..at]);
        if !text.trim().is_empty() {
            open.last_mut()
                .expect("the root")
                .children
                .push(Node::Text(text));
        }
        rest = &rest[at..];
        if let Some(comment) = rest.strip_prefix("<!--") {
            rest = comment.find("-->").map_or("", |end| &comment[end + 3..]);
            continue;
        }
        let end = tag_end(rest);
        let tag = &rest[1..end];
        rest = &rest[(end + 1).min(rest.len())..];
        if tag.starts_with('/') {
            if open.len() > 1 {
                let closed = open.pop().expect("an element");
                open.last_mut()
                    .expect("the root")
                    .children
                    .push(Node::Element(closed));
            }
            continue;
        }
        let tag = tag.trim_end_matches('/');
        let name_end = tag.find(char::is_whitespace).unwrap_or(tag.len());
        let element = Element {
            name: tag[..name_end].to_ascii_lowercase(),
            attributes: attributes(&tag[name_end..]),
            children: Vec::new(),
        };
        if VOID.contains(&element.name.as_str()) {
            open.last_mut()
                .expect("the root")
                .children
                .push(Node::Element(element));
        } else {
            open.push(element);
        }
    }
    while open.len() > 1 {
        let closed = open.pop().expect("an element");
        open.last_mut()
            .expect("the root")
            .children
            .push(Node::Element(closed));
    }
    open.pop().expect("the root")
}

/// Where the tag that begins here ends: at the first `>` outside a quoted value.
fn tag_end(tag: &str) -> usize {
    let mut quote = None;
    for (at, one) in tag.char_indices() {
        match (quote, one) {
            (None, '>') => return at,
            (None, '"' | '\'') => quote = Some(one),
            (Some(open), _) if open == one => quote = None,
            _ => {}
        }
    }
    tag.len()
}

fn attributes(mut text: &str) -> Vec<(String, String)> {
    let mut found = Vec::new();
    loop {
        text = text.trim_start();
        let end = text
            .find(|one: char| one == '=' || one.is_whitespace())
            .unwrap_or(text.len());
        if end == 0 {
            // Nothing is left, or a stray sign that is passed over.
            let Some(first) = text.chars().next() else {
                return found;
            };
            text = &text[first.len_utf8()..];
            continue;
        }
        let name = text[..end].to_ascii_lowercase();
        text = text[end..].trim_start();
        let Some(value) = text.strip_prefix('=') else {
            found.push((name, String::new()));
            continue;
        };
        let value = value.trim_start();
        let (value, after) = match value.chars().next() {
            Some(quote @ ('"' | '\'')) => {
                let inner = &value[1..];
                let end = inner.find(quote).unwrap_or(inner.len());
                (&inner[..end], &inner[(end + 1).min(inner.len())..])
            }
            _ => {
                let end = value.find(char::is_whitespace).unwrap_or(value.len());
                (&value[..end], &value[end..])
            }
        };
        found.push((name, decoded(value)));
        text = after;
    }
}

fn decoded(text: &str) -> String {
    let mut plain = String::with_capacity(text.len());
    let mut rest = text;
    while let Some(at) = rest.find('&') {
        plain.push_str(&rest[..at]);
        rest = &rest[at..];
        let end = rest.find(';').filter(|end| *end <= 10);
        let entity = end.map(|end| &rest[1..end]);
        let one = match entity {
            Some("amp") => Some('&'),
            Some("lt") => Some('<'),
            Some("gt") => Some('>'),
            Some("quot") => Some('"'),
            Some("apos") => Some('\''),
            Some("nbsp") => Some(' '),
            Some(code) => {
                let hex = code.strip_prefix("#x").or_else(|| code.strip_prefix("#X"));
                let number = match hex {
                    Some(hex) => u32::from_str_radix(hex, 16).ok(),
                    None => code
                        .strip_prefix('#')
                        .and_then(|decimal| decimal.parse().ok()),
                };
                number.and_then(char::from_u32)
            }
            None => None,
        };
        match (one, end) {
            (Some(one), Some(end)) => {
                plain.push(one);
                rest = &rest[end + 1..];
            }
            _ => {
                plain.push('&');
                rest = &rest[1..];
            }
        }
    }
    plain.push_str(rest);
    plain
}

impl Element {
    fn has_class(&self, name: &str) -> bool {
        let classes = self.attribute("class").unwrap_or_default();
        classes.split_whitespace().any(|class| class == name)
    }

    /// Every element in it that `fits`, in the order of the document. What fits is not looked into.
    fn all<'a>(&'a self, fits: &dyn Fn(&Element) -> bool, into: &mut Vec<&'a Element>) {
        for child in &self.children {
            match child {
                Node::Element(inner) if fits(inner) => into.push(inner),
                Node::Element(inner) => inner.all(fits, into),
                Node::Text(_) => {}
            }
        }
    }

    fn found(&self, fits: &dyn Fn(&Element) -> bool) -> Vec<&Element> {
        let mut found = Vec::new();
        self.all(fits, &mut found);
        found
    }

    /// The text in it, without what stands in an element of the class `but`.
    fn text(&self, but: &str) -> String {
        let mut words = Vec::new();
        for child in &self.children {
            match child {
                Node::Text(text) => words.push(text.trim().to_owned()),
                Node::Element(inner) if inner.has_class(but) => {}
                Node::Element(inner) => words.push(inner.text(but)),
            }
        }
        words.retain(|word| !word.is_empty());
        words.join(" ")
    }
}

/// A whole number as a page in English writes it.
fn counted(number: usize) -> String {
    #[allow(clippy::cast_precision_loss)] // the rows of a table
    format::number(number as f64, None, true).unwrap_or_default()
}

/// The table that the view of `Table` wrote into this element.
fn table_in(element: &Element, component: Option<&str>) -> Table {
    let named = |name: &'static str| move |one: &Element| one.name == name;
    let caption = element.found(&named("caption"));
    let headings = element.found(&|one| one.name == "th" && one.is("scope", "col"));
    let unit = |heading: &Element| {
        let units = heading.found(&|one| one.has_class("a2ui-unit"));
        units.first().map(|unit| unit.text("")).unwrap_or_default()
    };
    let bodies = element.found(&named("tbody"));
    let rows = bodies.iter().flat_map(|body| body.found(&named("tr")));
    // What the data has as words, else what it has as a number. What a page says of it comes later.
    let value = |cell: &Element| {
        let part = |class: &'static str| {
            let parts = cell.found(&move |one| one.has_class(class));
            parts.first().map(|part| part.text("")).unwrap_or_default()
        };
        Some(part("a2ui-plain"))
            .filter(|plain| !plain.is_empty())
            .unwrap_or_else(|| part("a2ui-number"))
    };
    let row = |row: &Element| {
        let name = row.found(&named("th"));
        let cells = row.found(&named("td"));
        (
            name.first().map(|name| value(name)).unwrap_or_default(),
            cells.iter().map(|cell| value(cell)).collect(),
        )
    };
    let rows: Vec<(String, Vec<String>)> = rows.map(row).collect();
    let total = element.found(&|one| one.has_class("a2ui-table-count"));
    let total = total
        .first()
        .and_then(|count| count.attribute("data-total"));
    let total = total.and_then(|total| total.parse::<usize>().ok());
    let count = total.filter(|total| *total > rows.len());
    Table {
        title: caption
            .first()
            .map(|caption| caption.text("a2ui-table-hint"))
            .unwrap_or_default(),
        columns: headings
            .iter()
            .map(|heading| (heading.text("a2ui-unit"), unit(heading)))
            .collect(),
        count: count.map_or(String::new(), |total| {
            format!("{} of {} rows", counted(rows.len()), counted(total))
        }),
        rows,
        component: component.map(str::to_owned),
    }
}

/// The tables and the figures in an element, each with the component that drew it.
fn data_in<'a>(
    element: &'a Element,
    mut component: Option<&'a str>,
    tables: &mut Vec<Table>,
    figures: &mut Vec<Figure>,
) {
    component = element.attribute("data-a2ui-id").or(component);
    if element.has_class("a2ui-table") {
        tables.push(table_in(element, component));
    } else if element.has_class("a2ui-figure") {
        let part = |class: &'static str| {
            let parts = element.found(&move |one| one.has_class(class));
            parts.first().map(|part| part.text("")).unwrap_or_default()
        };
        let number = element.found(&|one| one.has_class("a2ui-figure-number"));
        let number = number.first().copied().unwrap_or(element);
        let within = |class: &'static str| {
            let parts = number.found(&move |one| one.has_class(class));
            parts.first().map(|part| part.text("")).unwrap_or_default()
        };
        let change = element.found(&|one| one.has_class("a2ui-figure-change"));
        let before = change.first().and_then(|it| it.attribute("data-previous"));
        figures.push(Figure {
            label: part("a2ui-figure-label"),
            shows: Some(within("a2ui-plain"))
                .filter(|plain| !plain.is_empty())
                .unwrap_or_else(|| within("a2ui-number")),
            unit: within("a2ui-unit"),
            before: before.filter(|it| !it.is_empty()).map(str::to_owned),
            component: component.map(str::to_owned),
        });
    }
    for child in &element.children {
        if let Node::Element(inner) = child {
            data_in(inner, component, tables, figures);
        }
    }
}

/// What stands around an element.
#[derive(Default, Clone)]
struct Around<'a> {
    component: Option<&'a str>,
    label: Option<&'a Element>,
    /// The options of the group it is in go here, and are no controls of their own.
    in_group: bool,
    /// What a page writes under the table it is in, when that table is cut.
    count: Option<String>,
}

fn collect<'a>(
    element: &'a Element,
    around: &Around<'a>,
    controls: &mut Vec<Control>,
    words: &mut Vec<String>,
) {
    let mut around = around.clone();
    if let Some(id) = element.attribute("data-a2ui-id") {
        around.component = Some(id);
    }
    if element.has_class("a2ui-table") {
        let count = table_in(element, None).count;
        around.count = Some(count).filter(|count| !count.is_empty());
    }
    let labelled = || {
        around
            .label
            .map(Element::name_of)
            .or_else(|| element.attribute("aria-label").map(str::to_owned))
    };
    let control = |kind: Kind, name: String| Control {
        kind,
        name,
        component: around.component.map(str::to_owned),
        off: false,
        value: Vec::new(),
        options: Vec::new(),
        least: element.attribute("min").unwrap_or_default().to_owned(),
        most: element.attribute("max").unwrap_or_default().to_owned(),
    };
    let held = || {
        element
            .attribute("value")
            .map(str::to_owned)
            .into_iter()
            .collect::<Vec<_>>()
    };
    // Under a table a page writes how many rows there are of how many, and what the button for more says. A table
    // that is whole has neither.
    if element.has_class("a2ui-table-count") {
        words.extend(around.count.clone());
    }
    if element.has_class("a2ui-table-more") {
        if around.count.is_some() {
            controls.push(control(Kind::Button, "Show more rows".to_owned()));
        }
        return;
    }
    match element.name.as_str() {
        "label" => around.label = Some(element),
        "button" if element.is("role", "tab") => {
            controls.push(control(Kind::Tab, element.name_of()))
        }
        "button" => {
            let off =
                element.is("aria-disabled", "true") || element.attribute("disabled").is_some();
            controls.push(Control {
                off,
                ..control(Kind::Button, element.name_of())
            });
        }
        "img" => {
            let name = format!(
                "{} {}",
                element.attribute("src").unwrap_or_default(),
                element.attribute("alt").unwrap_or_default()
            );
            controls.push(control(Kind::Picture, name));
        }
        "textarea" => {
            let mut value = Vec::new();
            element.words(&mut value);
            controls.push(Control {
                value,
                ..control(Kind::Field, labelled().unwrap_or_default())
            });
        }
        "fieldset" | "select" => {
            let mut group = control(Kind::Choice, labelled().unwrap_or_default());
            options(element, None, &mut group);
            controls.push(group);
            around.in_group = true;
        }
        "input" if !around.in_group => {
            let name = labelled().unwrap_or_default();
            let kind = element.attribute("type").unwrap_or("text");
            let one = match kind {
                "checkbox" | "radio" => {
                    let on = if element.attribute("checked").is_some() {
                        "on"
                    } else {
                        "off"
                    };
                    Control {
                        value: vec![on.to_owned()],
                        ..control(Kind::Switch, name)
                    }
                }
                "range" => Control {
                    value: held(),
                    ..control(Kind::Slider, name)
                },
                "date" | "time" | "datetime-local" => Control {
                    value: held(),
                    ..control(Kind::Date, name)
                },
                "hidden" | "button" | "submit" => return,
                _ => {
                    words.extend(held());
                    Control {
                        value: held(),
                        ..control(Kind::Field, name)
                    }
                }
            };
            controls.push(one);
        }
        _ => {}
    }
    // A text that an agent wrote as Markdown is elements: a heading, a paragraph, a list. An ordered list shows the
    // number of each item, which stands in no text.
    let mut number = match element.name.as_str() {
        "ol" => element
            .attribute("start")
            .map_or(Some(1), |start| start.parse::<u64>().ok()),
        _ => None,
    };
    for child in &element.children {
        match child {
            Node::Text(text) => words.push(text.clone()),
            Node::Element(inner) => {
                if let (Some(now), "li") = (number, inner.name.as_str()) {
                    words.push(format!("{now}."));
                    number = now.checked_add(1);
                }
                collect(inner, &around, controls, words);
            }
        }
    }
}

/// The options of a group: what each is called, and which are chosen. The name of a `fieldset` is its legend.
fn options(element: &Element, label: Option<&Element>, group: &mut Control) {
    for child in &element.children {
        let Node::Element(inner) = child else {
            continue;
        };
        match inner.name.as_str() {
            "legend" => group.name = inner.name_of(),
            "option" => {
                group.options.push(inner.name_of());
                if inner.attribute("selected").is_some() {
                    group.value.push(inner.name_of());
                }
            }
            "input" => {
                let name = label.map(Element::name_of).unwrap_or_default();
                if inner.attribute("checked").is_some() {
                    group.value.push(name.clone());
                }
                group.options.push(name);
            }
            "label" => options(inner, Some(inner), group),
            _ => options(inner, label, group),
        }
    }
}
