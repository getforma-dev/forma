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

use std::collections::HashMap;
use std::sync::Arc;

use forma_a2ui::ssr::{render, Page, Views};
use forma_a2ui::{Catalog, Surface, Validator};
use serde_json::{json, Map, Value};
use unicode_ident::is_xid_continue;

use super::corpus::{json_of, root, Corpus};
use super::open::Open;

/// The catalogs with the views that a build compiled for them.
pub struct Stage {
    catalogs: Vec<Arc<Catalog>>,
    views: Vec<Views>,
}

impl Stage {
    pub fn new(corpus: &Corpus) -> Self {
        let built = [
            (
                corpus.kit_named("basic"),
                "crates/forma-server/tests/fixtures/catalog-views",
            ),
            (corpus.kit_named("workshop"), "evals/agent-ui/views"),
        ];
        let mut stage = Self {
            catalogs: Vec::new(),
            views: Vec::new(),
        };
        for (kit, folder) in built {
            let catalog = kit.catalog().clone();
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

    fn catalog(&self, id: &str) -> Result<&Arc<Catalog>, String> {
        let found = self.catalogs.iter().find(|catalog| catalog.id() == id);
        found.ok_or_else(|| format!("no views of the catalog {id}"))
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

/// A surface as a person finds it.
pub struct Screen {
    /// Every word on it.
    pub text: String,
    pub controls: Vec<Control>,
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
        let catalog = stage.catalog(surface.catalog_id().unwrap_or_default())?;
        let open = Open::of(surface, catalog);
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
        collect(
            &parse(tree_of(&html)),
            &Around::default(),
            &mut controls,
            &mut words,
        );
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

/// What stands around an element.
#[derive(Default, Clone)]
struct Around<'a> {
    component: Option<&'a str>,
    label: Option<&'a Element>,
    /// The options of the group it is in go here, and are no controls of their own.
    in_group: bool,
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
    for child in &element.children {
        match child {
            Node::Text(text) => words.push(text.clone()),
            Node::Element(inner) => collect(inner, &around, controls, words),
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
