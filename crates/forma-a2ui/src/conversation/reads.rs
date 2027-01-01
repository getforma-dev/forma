//! What an entry of an action's context reads, decided when the action is offered (AS-29).
//!
//! The thread keeps the answer and not the reason: one letter for an entry, and nothing of the surface that it was
//! decided from. So an answer of a model makes a thread keep little more than the answer has.
//!
//! One thing outlives the surface that it was read from: where the application's own components may have written
//! ([`Wrote`]). The next answer may take the component away, and what it wrote stays in the page's data.
//!
//! What depends on the moment of a press is decided there, in `press`: what the screen once placed, and whether the
//! page has the thread's last run.

use std::collections::{BTreeMap, BTreeSet};
use std::sync::Arc;

use serde_json::{Map, Value};

use super::press::{MAX_NAME, MAX_NAMED};
use crate::action::Wrote;
use crate::agent::APP;
use crate::catalog::Catalog;
use crate::check::{actions, holds_binding, Scope};
use crate::dataset::CATALOG_ID as FORMA_DATA;
use crate::eval::{parse_template, Part};
use crate::pointer;
use crate::ssr::BASIC;
use crate::topology::{Rows, Ways};
use crate::validate::SurfaceState;

/// The functions of the Basic Catalog. The answer of each is made of its arguments alone, none of them writes into the
/// data, and none but [`TEMPLATE`] reads an argument as a template. What any other function reads and writes is its
/// own business: one of the application's may take whatever the page has, and in an action it may write where it
/// likes. So is one that another catalog has under one of these names: a call is of the catalog that it names, or of
/// the surface's.
const PLAIN: &[&str] = &[
    "@index",
    "required",
    "regex",
    "length",
    "numeric",
    "email",
    "formatNumber",
    "formatCurrency",
    "formatDate",
    "pluralize",
    "openUrl",
    "and",
    "or",
    "not",
];
/// The function that reads the text of its argument as a template, after the argument was worked out.
const TEMPLATE: &str = "formatString";

/// Why an entry of a context is not told to a model. A thread keeps it as one letter.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum Mark {
    /// It reads what the application placed under `/app`, whichever way: by a path, from a row of a list that is
    /// there, in the arguments of a call at any depth, in a text with `${…}`, or as the whole data.
    App,
    /// It reads a member of the data that a setting of a component outside of the Basic Catalog and Forma Data is or
    /// was bound to. Such a component writes there what the application has it write, such as the key of a row.
    Written,
    /// Nobody can say what it reads, or what stands where it reads.
    Unknown,
}

impl Mark {
    const fn letter(mark: Option<Self>) -> char {
        match mark {
            None => '.',
            Some(Self::App) => 'a',
            Some(Self::Written) => 'w',
            Some(Self::Unknown) => 'u',
        }
    }
}

/// The mark of each entry of a context, from the letters that its offer was kept with: see [`Writes::marks`].
///
/// An offer without letters was kept by an older release, or by a build without a conversation. Then nobody can say,
/// and so for a letter that is not known here, and for an entry that is not among these.
pub(crate) fn marks_of<'a>(
    marks: Option<&str>,
    context: &'a Map<String, Value>,
) -> BTreeMap<&'a str, Option<Mark>> {
    let letters = marks.unwrap_or_default().bytes().map(Some);
    let letters = letters.chain(std::iter::repeat(None));
    let mark = |letter| match letter {
        Some(b'.') => None,
        Some(b'a') => Some(Mark::App),
        Some(b'w') => Some(Mark::Written),
        _ => Some(Mark::Unknown),
    };
    let names = names(context).into_iter().map(String::as_str);
    names.zip(letters.map(mark)).collect()
}

/// The names of the entries in the order of the letters, which is the same however a map keeps them.
fn names(context: &Map<String, Value>) -> Vec<&String> {
    let mut names: Vec<&String> = context.keys().collect();
    names.sort_unstable();
    names
}

impl Wrote {
    /// Whether anything may have been written at all.
    pub(crate) fn is_any(&self) -> bool {
        self.anywhere || !self.members.is_empty()
    }

    /// Adds what was found since. It names as many members as the record of a screen does, and past that it is any.
    pub(crate) fn add(&mut self, other: Self) {
        self.anywhere |= other.anywhere;
        self.members.extend(other.members);
        let is_long = self.members.iter().any(|name| name.len() > MAX_NAME);
        if self.anywhere || is_long || self.members.len() > MAX_NAMED {
            self.anywhere = true;
            self.members.clear();
        }
    }
}

/// What the components of a surface write into its data, beside the model that wrote the surface and a person who
/// types into a field of the Basic Catalog.
#[derive(Debug, Default)]
pub(crate) struct Writes {
    /// The catalog of the surface, in which a call runs that names none.
    catalog: String,
    /// The members of the data that a setting of a component outside of the Basic Catalog and Forma Data is bound to.
    members: BTreeSet<String>,
    /// Any member may be written: such a setting is bound to a place that nobody can name, or an action of the
    /// surface calls a function that is not of the Basic Catalog.
    anywhere: bool,
}

impl Writes {
    /// Reads a surface once, before its actions are offered.
    pub(crate) fn of(state: &SurfaceState, ways: &mut Ways) -> Self {
        let mut writes = Self {
            catalog: state.catalog_id().unwrap_or_default().to_owned(),
            ..Self::default()
        };
        for (id, component, catalog) in state.drawn() {
            writes.read(component, catalog, || state.rows_of(&id, ways));
        }
        writes
    }

    /// Whether this component of a surface may write anything, wherever it is drawn. It costs what the component has,
    /// and not the size of the surface.
    pub(crate) fn may_be_by(state: &SurfaceState, id: &str) -> bool {
        let mut writes = Self {
            catalog: state.catalog_id().unwrap_or_default().to_owned(),
            ..Self::default()
        };
        if let Some((component, catalog)) = state.placed(id) {
            writes.read(component, catalog, || None);
        }
        writes.wrote().is_any()
    }

    fn read(
        &mut self,
        component: &Value,
        catalog: &Arc<Catalog>,
        rows: impl FnOnce() -> Option<Rows>,
    ) {
        let scope = Scope::new(std::slice::from_ref(catalog), Some(catalog.id()));
        let acts = actions(component, &scope);
        // A function may write only while an action runs, and there it has the whole data.
        for action in acts.iter().filter_map(|path| component.pointer(path)) {
            let mut read = Read::on(&self.catalog);
            read.value(action, None, None);
            self.anywhere |= read.calls;
        }
        if is_known_catalog(catalog.id()) {
            return;
        }
        // What such a component is bound to beside its actions, which only read.
        let mut settings = component.clone();
        for path in &acts {
            if let Some(action) = settings.pointer_mut(path) {
                *action = Value::Null;
            }
        }
        let mut read = Read::on(&self.catalog);
        read.value(&settings, rows().as_ref(), None);
        self.anywhere |= read.is_whole || read.is_lost;
        self.members.extend(read.members);
    }

    /// With what was found on the surface before.
    pub(crate) fn after(mut self, before: Option<&Wrote>) -> Self {
        let mut wrote = before.cloned().unwrap_or_default();
        wrote.add(Wrote {
            members: std::mem::take(&mut self.members),
            anywhere: self.anywhere,
        });
        (self.members, self.anywhere) = (wrote.members, wrote.anywhere);
        self
    }

    /// What a thread keeps of it.
    pub(crate) fn wrote(self) -> Wrote {
        Wrote {
            members: self.members,
            anywhere: self.anywhere,
        }
    }

    /// One letter for each entry of a context, in the order of their names, for a component that is drawn in `rows`.
    /// `None` for a context without entries.
    pub(crate) fn marks(
        &self,
        context: &Map<String, Value>,
        rows: Option<&Rows>,
    ) -> Option<String> {
        let letter = |name: &&String| Mark::letter(self.mark(&context[name.as_str()], rows));
        Some(names(context).iter().map(letter).collect()).filter(|_| !context.is_empty())
    }

    fn mark(&self, written: &Value, rows: Option<&Rows>) -> Option<Mark> {
        let mut read = Read::on(&self.catalog);
        read.value(written, rows, None);
        if read.is_whole || read.members.contains(APP) {
            Some(Mark::App)
        } else if read.is_lost || read.calls {
            Some(Mark::Unknown)
        } else if !read.members.is_disjoint(&self.members) {
            Some(Mark::Written)
        } else if self.anywhere && !read.members.is_empty() {
            Some(Mark::Unknown)
        } else {
            None
        }
    }
}

/// What a value of a component reads of the data, whichever way: by a path, in the arguments of a call at any depth,
/// or in a text with `${…}`.
#[derive(Debug)]
struct Read<'a> {
    /// The catalog of the surface.
    catalog: &'a str,
    /// The members of the data that its paths begin in.
    members: BTreeSet<String>,
    /// A path of it is the whole data.
    is_whole: bool,
    /// Nobody can say what it reads: a path of it cannot be read or goes on from a row that nobody knows, or a
    /// template of it cannot be read here or is only known in the page.
    is_lost: bool,
    /// It calls a function that is not of the Basic Catalog.
    calls: bool,
}

impl<'a> Read<'a> {
    fn on(catalog: &'a str) -> Self {
        Self {
            catalog,
            members: BTreeSet::new(),
            is_whole: false,
            is_lost: false,
            calls: false,
        }
    }

    /// `rows` are the members in whose lists the component is drawn. `call` is the catalog of the call that the value
    /// is an argument of, if it is one: there a text may be a template, whose calls run in that catalog.
    fn value(&mut self, value: &Value, rows: Option<&Rows>, call: Option<&str>) {
        match (value, call) {
            (Value::String(text), Some(catalog)) if text.contains("${") => {
                self.text(text, rows, catalog);
            }
            (Value::Array(items), _) => items.iter().for_each(|item| self.value(item, rows, call)),
            (Value::Object(object), _) => {
                match object.get("@path") {
                    Some(Value::String(path)) => self.path(path, rows),
                    // A path that is no text is no binding that a page reads, and nobody can say what it is.
                    Some(_) => self.is_lost = true,
                    None => {}
                }
                let mut call = call;
                if let Some(name) = object.get("@call") {
                    let name = name.as_str().unwrap_or_default();
                    // A catalog that is no text is none that a page has.
                    let named = object.get("catalogId");
                    let catalog = named.map_or(self.catalog, |id| id.as_str().unwrap_or_default());
                    self.calls |= !is_known(name, catalog);
                    // A template that is not written out may hold any path.
                    self.is_lost |=
                        name == TEMPLATE && object.get("args").is_some_and(holds_binding);
                    call = Some(catalog);
                }
                object
                    .values()
                    .for_each(|member| self.value(member, rows, call));
            }
            _ => {}
        }
    }

    /// The same for a text with `${…}`, whose calls run in `catalog`. One that cannot be read here may be read in
    /// the page, as anything.
    fn text(&mut self, text: &str, rows: Option<&Rows>, catalog: &str) {
        match parse_template(text) {
            Ok(parts) => parts.iter().for_each(|part| self.part(part, rows, catalog)),
            Err(_) => (self.is_lost, self.calls) = (true, self.calls || catalog != BASIC),
        }
    }

    fn part(&mut self, part: &Part, rows: Option<&Rows>, catalog: &str) {
        match part {
            Part::Path(path) => self.path(path, rows),
            Part::Call(name, _) if !is_known(name, catalog) => self.calls = true,
            Part::Call(name, arguments) => {
                for (_, argument) in arguments {
                    match argument {
                        Part::Text(text) if text.contains("${") => self.text(text, rows, catalog),
                        Part::Path(_) | Part::Call(..) if name == TEMPLATE => self.is_lost = true,
                        argument => self.part(argument, rows, catalog),
                    }
                }
            }
            _ => {}
        }
    }

    /// Notes where a path leads: the member that it begins in, or the whole data.
    fn path(&mut self, path: &str, rows: Option<&Rows>) {
        if path.starts_with('/') {
            return match pointer::parse(path) {
                Ok(names) => self.begins(names.into_iter().next()),
                Err(_) => self.is_lost = true,
            };
        }
        // From the row of a list: `.` and the empty path are the row itself.
        let own = if path == "." { "" } else { path };
        let rows = rows.filter(|rows| !rows.is_empty());
        let (Ok(inside), Some(rows)) = (pointer::parse(&format!("/{own}")), rows) else {
            self.is_lost = true;
            return;
        };
        for row in rows {
            // Outside of a list the path goes on from the top.
            self.begins(row.clone().or_else(|| inside.first().cloned()));
        }
    }

    fn begins(&mut self, member: Option<String>) {
        match member {
            Some(member) => drop(self.members.insert(member)),
            None => self.is_whole = true,
        }
    }
}

/// Whether the components of this catalog write nothing but what a person types or picks, and the key of a column.
pub(crate) fn is_known_catalog(id: &str) -> bool {
    [BASIC, FORMA_DATA].contains(&id)
}

/// Whether it is known here what a function reads and writes: it is one of the Basic Catalog.
fn is_known(name: &str, catalog: &str) -> bool {
    catalog == BASIC && (name == TEMPLATE || PLAIN.contains(&name))
}

#[cfg(test)]
pub(crate) mod tests {
    use serde_json::json;

    use super::*;
    use crate::{Catalog, Surface};

    fn top() -> Rows {
        Rows::from([None])
    }

    fn in_list(member: &str) -> Rows {
        Rows::from([Some(member.to_owned())])
    }

    /// Whether a value is marked as one that reads the application's data, or that nobody can read.
    fn reads(value: Value) -> bool {
        on_basic().mark(&value, Some(&top())).is_some()
    }

    /// A surface of the Basic Catalog on which no component writes.
    fn on_basic() -> Writes {
        Writes {
            catalog: BASIC.to_owned(),
            ..Writes::default()
        }
    }

    #[test]
    fn what_reads_the_applications_data_is_found_at_any_depth_and_what_cannot_be_read_counts() {
        let calls = |name: &str, value: Value| json!({ "@call": name, "args": { "value": value } });
        let call = |value: Value| calls("formatString", value);
        assert!(!reads(
            json!({ "a": [1, "${/app/x}", { "@path": "/mine" }] })
        ));
        assert!(reads(json!({ "a": [1, { "b": { "@path": "/app/x" } }] })));
        assert!(reads(json!({ "@path": 7 })), "a path that is no text");
        // In a call a text may be a template, and one that cannot be read reads all.
        assert!(reads(call(json!("${/app/x}"))));
        assert!(reads(call(json!(["deep", { "in": "${/app/x}" }]))));
        assert!(
            reads(call(json!("${/mine"))),
            "a template that does not end"
        );
        assert!(!reads(call(json!("${/mine/x} and \\${/app/x}"))));
        assert!(!reads(call(json!("no template: /app/x"))));
        assert!(reads(calls("required", json!("${/app/x}"))));
        // A template that is made in the page may be any.
        let mine = || json!({ "@path": "/mine/x" });
        assert!(reads(call(mine())));
        assert!(reads(call(call(json!("\\${/app/x}")))));
        assert!(reads(call(json!("${formatString(value: ${/mine/x})}"))));
        assert!(reads(call(json!(
            "${formatString(value: formatString(value: 'x'))}"
        ))));
        assert!(!reads(call(json!(
            "${formatString(value: 'x ${/mine/x}')}"
        ))));
        // Any other function of the Basic Catalog makes its answer of its arguments.
        assert!(!reads(calls("formatNumber", mine())));
        assert!(!reads(call(json!("${formatNumber(value: ${/mine/x})}"))));
        assert!(!reads(json!({ "@call": "@index" })));
        // What one of the application's own reads is not known, whatever it is given.
        assert!(reads(calls("lookUp", json!("/app/x"))));
        assert!(reads(call(json!("${lookUp(value: 'x')}"))));
        assert!(
            reads(json!({ "@call": 7 })),
            "a function whose name is no text"
        );
    }

    #[test]
    fn a_path_is_in_the_applications_data_by_where_it_ends_up_and_in_doubt_it_is() {
        let (root, mine, apps) = (top(), in_list("mine"), in_list("app"));
        let both = Rows::from([None, Some("app".to_owned())]);
        for (path, rows, expected) in [
            ("/how", Some(&root), None),
            ("/mine/app", Some(&root), None),
            ("/application", Some(&root), None),
            ("/app", Some(&root), Some(Mark::App)),
            ("/app/plants/0/name", Some(&root), Some(Mark::App)),
            ("//app//plants", Some(&root), Some(Mark::App)),
            ("/a~1b/app", Some(&root), None),
            // The whole data holds it.
            ("/", Some(&root), Some(Mark::App)),
            ("", Some(&root), Some(Mark::App)),
            (".", Some(&root), Some(Mark::App)),
            // Without a first slash it goes on from the row, and outside of a list from the top.
            ("name", Some(&root), None),
            ("app/plants", Some(&root), Some(Mark::App)),
            ("name", Some(&mine), None),
            ("app", Some(&mine), None),
            (".", Some(&mine), None),
            ("name", Some(&apps), Some(Mark::App)),
            (".", Some(&apps), Some(Mark::App)),
            ("name", Some(&both), Some(Mark::App)),
            ("/how", Some(&apps), None),
            // What cannot be read, and a row that nobody knows.
            ("/a~2b", Some(&root), Some(Mark::Unknown)),
            ("a~2b", Some(&root), Some(Mark::Unknown)),
            ("/__proto__/app", Some(&root), Some(Mark::Unknown)),
            ("name", None, Some(Mark::Unknown)),
            ("name", Some(&Rows::new()), Some(Mark::Unknown)),
            ("/how", None, None),
        ] {
            let mark = on_basic().mark(&json!({ "@path": path }), rows);
            assert_eq!(mark, expected, "{path:?} in {rows:?}");
        }
    }

    #[test]
    fn an_entry_that_reads_where_a_component_of_the_application_writes_is_marked_and_so_is_all_after_a_call(
    ) {
        let writes = Writes {
            members: BTreeSet::from(["selected".to_owned()]),
            ..on_basic()
        };
        let mark = |writes: &Writes, value: Value| writes.mark(&value, Some(&top()));
        assert_eq!(
            mark(&writes, json!({ "@path": "/selected" })),
            Some(Mark::Written)
        );
        // A part of the member, the member from the top, and in a text.
        assert_eq!(
            mark(&writes, json!({ "@path": "/selected/0/id" })),
            Some(Mark::Written)
        );
        assert_eq!(
            mark(&writes, json!({ "@path": "selected" })),
            Some(Mark::Written)
        );
        let text = json!({ "@call": "formatString", "args": { "value": "Job ${/selected}" } });
        assert_eq!(mark(&writes, text), Some(Mark::Written));
        assert_eq!(
            writes.mark(&json!({ "@path": "id" }), Some(&in_list("selected"))),
            Some(Mark::Written)
        );
        // The data of the application is that before all.
        assert_eq!(
            mark(
                &writes,
                json!([{ "@path": "/selected" }, { "@path": "/app" }])
            ),
            Some(Mark::App)
        );
        assert_eq!(mark(&writes, json!({ "@path": "/how" })), None);
        assert_eq!(mark(&writes, json!("selected")), None);
        // Where anything may be written, whatever reads the data is in doubt. What is written out is not.
        let anywhere = Writes {
            anywhere: true,
            ..on_basic()
        };
        assert_eq!(
            mark(&anywhere, json!({ "@path": "/how" })),
            Some(Mark::Unknown)
        );
        assert_eq!(mark(&anywhere, json!({ "lit": ["yes", 3] })), None);
        assert_eq!(mark(&anywhere, json!({ "@call": "@index" })), None);
    }

    #[test]
    fn the_letters_of_an_offer_stand_in_the_order_of_the_names_and_one_that_is_missing_tells_nothing(
    ) {
        let writes = Writes {
            members: BTreeSet::from(["selected".to_owned()]),
            ..on_basic()
        };
        let context = json!({
            "d": { "@call": "lookUp", "args": {} },
            "b": { "@path": "/app/owner" },
            "c": { "@path": "/selected" },
            "a": "written out",
            "e": { "@path": "/how" },
        });
        let context = context.as_object().unwrap();
        let marks = writes.marks(context, Some(&top()));
        assert_eq!(marks.as_deref(), Some(".awu."));
        let of = |marks: Option<&str>, entry: &str| {
            let marks = marks_of(marks, context);
            marks.get(entry).copied().unwrap_or(Some(Mark::Unknown))
        };
        assert_eq!(of(marks.as_deref(), "a"), None);
        assert_eq!(of(marks.as_deref(), "b"), Some(Mark::App));
        assert_eq!(of(marks.as_deref(), "c"), Some(Mark::Written));
        assert_eq!(of(marks.as_deref(), "d"), Some(Mark::Unknown));
        assert_eq!(of(marks.as_deref(), "e"), None);
        // No letters, too few of them, a letter of a later release, and an entry that the offer has not.
        assert_eq!(of(None, "e"), Some(Mark::Unknown));
        assert_eq!(of(Some(".awu"), "e"), Some(Mark::Unknown));
        assert_eq!(of(Some("....z"), "e"), Some(Mark::Unknown));
        assert_eq!(of(marks.as_deref(), "f"), Some(Mark::Unknown));
        // A context without entries keeps nothing.
        assert_eq!(writes.marks(&Map::new(), Some(&top())), None);
    }

    #[test]
    fn what_was_written_on_a_surface_before_marks_an_entry_and_is_kept_within_bounds() {
        let found = |names: &[&str]| Wrote {
            members: names.iter().map(|name| (*name).to_owned()).collect(),
            anywhere: false,
        };
        let any = Wrote {
            anywhere: true,
            ..Wrote::default()
        };
        let mark = |before: Option<&Wrote>| {
            let writes = on_basic().after(before);
            writes.mark(&json!({ "@path": "/selected" }), Some(&top()))
        };
        assert_eq!(mark(None), None);
        assert_eq!(mark(Some(&found(&["other"]))), None);
        assert_eq!(mark(Some(&found(&["selected"]))), Some(Mark::Written));
        assert_eq!(mark(Some(&any)), Some(Mark::Unknown));
        // What is found adds up, and what may be anywhere stays so.
        let mut wrote = found(&["a"]);
        wrote.add(found(&["b"]));
        assert_eq!(wrote, found(&["a", "b"]));
        // As many names as the record of a screen has, each as long: past that nobody can say.
        let names: Vec<String> = (0..=MAX_NAMED).map(|n| format!("m{n}")).collect();
        let names: Vec<&str> = names.iter().map(String::as_str).collect();
        let (longest, longer) = ("n".repeat(MAX_NAME), "n".repeat(MAX_NAME + 1));
        for (names, is_named) in [
            (&names[..MAX_NAMED], true),
            (&names[..], false),
            (&[longest.as_str()][..], true),
            (&[longer.as_str()][..], false),
        ] {
            let mut wrote = Wrote::default();
            names.iter().for_each(|name| wrote.add(found(&[name])));
            let expected = if is_named { found(names) } else { any.clone() };
            assert_eq!(wrote, expected);
            wrote.add(found(&["a"]));
            assert_eq!(wrote.anywhere, !is_named || names.len() == MAX_NAMED);
        }
        // A thread reads it back as it was.
        for wrote in [Wrote::default(), found(&["a", "b"]), any] {
            assert_eq!(
                serde_json::from_value::<Wrote>(json!(wrote)).unwrap(),
                wrote
            );
        }
    }

    fn catalog(document: &str) -> Arc<Catalog> {
        let document: Value = serde_json::from_str(document).unwrap();
        Arc::new(Catalog::from_json(&document).unwrap())
    }

    pub(crate) fn basic() -> Arc<Catalog> {
        catalog(include_str!(
            "../../../../spec/vendor/a2ui/upstream/catalogs/basic/v1/catalog.json"
        ))
    }

    pub(crate) const OWN: &str = "https://example.com/catalogs/own/v1/catalog.json";

    /// A catalog of an application: a component that writes `value` and raises `open`, and a function.
    pub(crate) fn own() -> Arc<Catalog> {
        let text = json!({ "$ref": "common_types.json#/$defs/DynamicString" });
        let action = json!({ "$ref": "common_types.json#/$defs/Action" });
        let pick = json!({ "type": "object", "properties": {
            "component": { "const": "Pick" }, "label": text, "value": text, "open": action } });
        let copy = json!({ "type": "object", "returnType": "void",
            "properties": { "@call": { "const": "copy" }, "args": { "type": "object" } }, "required": ["@call"] });
        let document = json!({ "protocolVersion": "1.0", "catalogId": OWN,
            "components": { "Pick": pick }, "functions": { "copy": copy } });
        catalog(&document.to_string())
    }

    /// What is read of a surface with one component of the application's catalog in the rows of `list`, with these
    /// settings, beside a field and a button of the Basic Catalog.
    fn writes_of(list: &str, mut pick: Value, action: Value) -> Writes {
        let mut surface = Surface::new("answer", &[basic(), own()]).unwrap();
        pick["@catalogId"] = json!(OWN);
        let field = json!({ "label": "How", "value": { "@path": "/how" } });
        surface
            .component(
                "root",
                "Column",
                json!({ "children": ["list", "how", "go"] }),
            )
            .unwrap()
            .component(
                "list",
                "List",
                json!({ "children": { "componentId": "pick", "path": list } }),
            )
            .unwrap()
            .component("pick", "Pick", pick)
            .unwrap()
            .component("how", "TextField", field)
            .unwrap()
            .component(
                "go",
                "Button",
                json!({ "child": "label", "action": action }),
            )
            .unwrap()
            .component("label", "Text", json!({ "text": "Go" }))
            .unwrap();
        Writes::of(surface.state().unwrap(), &mut Ways::new())
    }

    fn members(writes: &Writes) -> Vec<&str> {
        writes.members.iter().map(String::as_str).collect()
    }

    #[test]
    fn the_two_catalogs_whose_components_write_what_a_person_does_are_known_by_their_ids() {
        assert_eq!(basic().id(), BASIC);
        assert_eq!(
            catalog(include_str!("../data/catalog.json")).id(),
            FORMA_DATA
        );
    }

    #[test]
    fn a_surface_is_read_for_what_a_component_of_another_catalog_is_bound_to_and_for_a_call_in_an_action(
    ) {
        let call = |name: &str, args: Value| json!({ "@call": name, "args": args });
        let go = json!({ "event": { "name": "go", "context": { "how": { "@path": "/how" } } } });
        let open = |context: Value| json!({ "event": { "name": "open", "context": context } });
        // The component writes `value`. What its action reads is not written by it, and what a field of the Basic
        // Catalog is bound to is typed.
        let pick = json!({ "value": { "@path": "/selected" }, "open": open(json!({ "job": { "@path": "/picked" } })) });
        let writes = writes_of("/mine/rows", pick, go.clone());
        assert_eq!(
            (members(&writes), writes.anywhere),
            (vec!["selected"], false)
        );
        // In a row its path goes on from the list.
        let writes = writes_of(
            "/mine/rows",
            json!({ "value": { "@path": "name" } }),
            go.clone(),
        );
        assert_eq!((members(&writes), writes.anywhere), (vec!["mine"], false));
        // The whole data, and a list whose member is too long to name.
        let whole = json!({ "value": { "@path": "/" } });
        assert!(writes_of("/mine/rows", whole, go.clone()).anywhere);
        let long = format!("/{}/rows", "m".repeat(65));
        assert!(writes_of(&long, json!({ "value": { "@path": "name" } }), go.clone()).anywhere);
        assert!(!writes_of(&long, json!({ "value": { "@path": "/name" } }), go.clone()).anywhere);
        let writes = writes_of("/mine/rows", json!({ "value": "written out" }), go.clone());
        assert_eq!((members(&writes), writes.anywhere), (vec![], false));

        // A function of the Basic Catalog in an action writes nothing. One of another catalog may write anywhere.
        let runs = |call: Value| json!({ "functionCall": call });
        let url = json!({ "url": "https://example.com/" });
        let pick = |open: Value| json!({ "label": "Jobs", "open": open });
        assert!(!writes_of("/mine/rows", pick(go.clone()), runs(call("openUrl", url))).anywhere);
        let copy = json!({ "@call": "copy", "catalogId": OWN, "args": { "to": "/how" } });
        for action in [runs(copy.clone()), open(json!({ "x": copy.clone() }))] {
            let writes = writes_of("/mine/rows", pick(action.clone()), go.clone());
            assert!(writes.anywhere, "{action}");
            // Also from a button of the Basic Catalog.
            assert!(writes_of("/mine/rows", pick(go.clone()), action).anywhere);
        }
        // Outside of an action no function writes.
        assert!(!writes_of("/mine/rows", json!({ "label": copy }), go).anywhere);
    }

    #[test]
    fn a_component_in_the_rows_of_more_lists_than_are_named_reads_from_a_row_what_nobody_can_say() {
        for (lists, letters) in [(8, "."), (9, "u")] {
            let ids: Vec<String> = (0..lists).map(|n| format!("l{n}")).collect();
            let go = json!({ "event": { "name": "go", "context": { "x": { "@path": "name" } } } });
            let mut surface = Surface::new("answer", &[basic()]).unwrap();
            surface
                .component("root", "Column", json!({ "children": ids }))
                .unwrap()
                .component("go", "Button", json!({ "child": "label", "action": go }))
                .unwrap()
                .component("label", "Text", json!({ "text": "Go" }))
                .unwrap();
            for (n, id) in ids.iter().enumerate() {
                let children = json!({ "componentId": "go", "path": format!("/m{n}/rows") });
                let list = json!({ "children": children });
                surface.component(id, "List", list).unwrap();
            }
            let state = surface.state().unwrap();
            let mut ways = Ways::new();
            let rows = state.rows_of("go", &mut ways);
            assert_eq!(
                rows.as_ref().map(Rows::len),
                Some(lists).filter(|_| lists == 8)
            );
            let writes = Writes::of(state, &mut ways);
            let context = json!({ "x": { "@path": "name" } });
            let marks = writes.marks(context.as_object().unwrap(), rows.as_ref());
            assert_eq!(marks.as_deref(), Some(letters));
        }
    }

    #[test]
    fn a_call_that_may_write_is_found_in_an_action_at_any_depth_and_in_a_text() {
        let call = |name: &str, args: Value| json!({ "@call": name, "args": args });
        let text = |value: &str| call("formatString", json!({ "value": value }));
        let event = |x: Value| json!({ "event": { "name": "go", "context": { "x": x } } });
        for (action, expected) in [
            (
                json!({ "functionCall": call("copy", json!({ "to": "/how" })) }),
                true,
            ),
            (
                json!({ "functionCall": call("openUrl", json!({ "url": call("copy", json!({})) })) }),
                true,
            ),
            (event(call("copy", json!({}))), true),
            (event(text("${copy(to: '/how')}")), true),
            (
                event(text("${formatNumber(value: copy(to: '/how'))}")),
                true,
            ),
            // The calls of a text run in the catalog of its `formatString`. One of the Basic Catalog has none that
            // writes, also when the text cannot be read here or is only known in the page.
            (event(text("${/how")), false),
            (
                event(call(
                    "formatString",
                    json!({ "value": { "@path": "/template" } }),
                )),
                false,
            ),
            (
                event(
                    json!({ "@call": "formatString", "catalogId": OWN, "args": { "value": "${/how}" } }),
                ),
                true,
            ),
            (
                event(json!({ "@call": "formatNumber", "catalogId": OWN, "args": { "value": 1 } })),
                true,
            ),
            (
                event(json!({ "@call": "formatNumber", "catalogId": 7, "args": { "value": 1 } })),
                true,
            ),
            (
                json!({ "functionCall": call("openUrl", json!({ "url": "https://example.com/" })) }),
                false,
            ),
            (event(text("${formatNumber(value: ${/how})}")), false),
            (event(json!("copy(to: '/how')")), false),
            (event(json!({ "@path": "how" })), false),
        ] {
            let mut read = Read::on(BASIC);
            read.value(&action, None, None);
            assert_eq!(read.calls, expected, "{action}");
        }
    }

    #[test]
    fn a_function_is_of_the_basic_catalog_by_the_catalog_that_its_call_runs_in_and_not_by_its_name()
    {
        let named = |catalog: &str, value: Value| json!({ "@call": "formatString", "catalogId": catalog, "args": { "value": value } });
        let bare = |name: &str, value: Value| json!({ "@call": name, "args": { "value": value } });
        let mine = || json!({ "@path": "/mine/x" });
        let mark = |catalog: &str, value: Value| {
            let writes = Writes {
                catalog: catalog.to_owned(),
                ..Writes::default()
            };
            writes.mark(&value, Some(&top()))
        };
        // On a surface of the Basic Catalog a call that names none is of it. One that names another is not, whatever
        // its name is, and neither are the calls in its text.
        assert_eq!(mark(BASIC, bare("formatNumber", mine())), None);
        assert_eq!(
            mark(
                BASIC,
                named(BASIC, json!("${formatNumber(value: ${/mine/x})}"))
            ),
            None
        );
        assert_eq!(
            mark(BASIC, named(OWN, json!("no template"))),
            Some(Mark::Unknown)
        );
        let number = json!({ "@call": "formatNumber", "catalogId": OWN, "args": { "value": 1 } });
        assert_eq!(mark(BASIC, number.clone()), Some(Mark::Unknown));
        // On a surface of another catalog it is the other way round: a function of that catalog may have the name.
        assert_eq!(mark(OWN, bare("formatNumber", mine())), Some(Mark::Unknown));
        assert_eq!(
            mark(OWN, bare("formatString", json!("${/mine/x}"))),
            Some(Mark::Unknown)
        );
        assert_eq!(mark(OWN, named(BASIC, json!("It is ${/mine/x}"))), None);
        assert_eq!(
            mark(
                OWN,
                named(BASIC, json!("${formatNumber(value: ${/mine/x})}"))
            ),
            None
        );
        // A call in the arguments that names no catalog runs in the surface's, also inside one of the Basic Catalog.
        assert_eq!(
            mark(OWN, named(BASIC, bare("formatNumber", mine()))),
            Some(Mark::Unknown)
        );
        assert_eq!(mark(OWN, json!("written out")), None);
        assert_eq!(mark("", bare("formatNumber", mine())), Some(Mark::Unknown));
    }
}
