//! A surface as HTML from the server (FORMA-510): what the first HTML holds, row by row of
//! docs/design/agent-ui/SSR.md section 2, what is refused before the server listens, and what is never drawn.
//!
//! Whether a page takes this HTML over node by node is held in a browser, by `packages/a2ui/e2e/server-parity.spec.ts`.

#[path = "ssr/caps.rs"]
mod caps;
#[path = "ssr/data.rs"]
mod data;
#[path = "ssr/hostile.rs"]
mod hostile;
#[path = "ssr/startup.rs"]
mod startup;
#[path = "ssr/support.rs"]
mod support;
#[path = "ssr/text.rs"]
mod text;

use forma_a2ui::agui::PageSurfaces;
use forma_a2ui::eval::COMPUTED;
use forma_a2ui::ssr::{render, RenderError};
use forma_a2ui::{decode_action, ActionError, Surface, ValidationConfig, Validator};
use serde_json::{json, Value};

use support::{
    basic_document, block_of, block_text, element, json_of, keys_of, page, tags_of, tree_of,
    views_of, words_of, Stage, BASIC, REPORTS,
};

fn text(id: &'static str, words: &str) -> (&'static str, &'static str, Value) {
    (id, "Text", json!({ "text": words }))
}

/// One of each of the 18, with what each needs.
fn every_component() -> Vec<(&'static str, &'static str, Value)> {
    let required = json!([{ "condition": { "@call": "required", "args": { "value": { "@path": "/name" } } }, "message": "Say your name." }]);
    vec![
        ("root", "Card", json!({ "child": "column" })),
        (
            "column",
            "Column",
            json!({ "children": ["row", "list", "tabs", "modal", "divider", "field", "box", "choice", "slider", "date", "button"] }),
        ),
        (
            "row",
            "Row",
            json!({ "children": ["words", "picture", "icon", "film", "sound"] }),
        ),
        text("words", "Three orders are ready."),
        (
            "picture",
            "Image",
            json!({ "url": "https://media.example/hills.png", "description": "Hills at dusk" }),
        ),
        ("icon", "Icon", json!({ "name": "home" })),
        (
            "film",
            "Video",
            json!({ "url": "https://media.example/tour.mp4" }),
        ),
        (
            "sound",
            "AudioPlayer",
            json!({ "url": "https://media.example/note.mp3", "description": "A voice note" }),
        ),
        (
            "list",
            "List",
            json!({ "children": { "componentId": "line", "path": "/lines" } }),
        ),
        ("line", "Text", json!({ "text": { "@path": "name" } })),
        (
            "tabs",
            "Tabs",
            json!({ "tabs": [{ "title": "Open", "child": "open" }, { "title": "Closed", "child": "closed" }] }),
        ),
        text("open", "The open panel"),
        text("closed", "The closed panel"),
        (
            "modal",
            "Modal",
            json!({ "trigger": "trigger", "content": "content" }),
        ),
        text("trigger", "More"),
        text("content", "Inside the dialog"),
        ("divider", "Divider", json!({})),
        (
            "field",
            "TextField",
            json!({ "label": "Name", "value": { "@path": "/name" }, "@checks": required }),
        ),
        (
            "box",
            "CheckBox",
            json!({ "label": "I agree", "value": { "@path": "/agreed" } }),
        ),
        (
            "choice",
            "ChoicePicker",
            json!({ "label": "Size", "options": [{ "label": "Small", "value": "s" }, { "label": "Large", "value": "l" }], "value": { "@path": "/size" } }),
        ),
        (
            "slider",
            "Slider",
            json!({ "label": "Volume", "value": { "@path": "/volume" }, "max": 10 }),
        ),
        (
            "date",
            "DateTimeInput",
            json!({ "label": "Day", "value": { "@path": "/day" }, "enableDate": true }),
        ),
        (
            "button",
            "Button",
            json!({ "child": "go", "action": { "event": { "name": "send" } } }),
        ),
        text("go", "Send"),
    ]
}

fn everything() -> Value {
    json!({ "lines": [{ "name": "milk" }, { "name": "eggs" }], "name": "Ada", "agreed": true, "size": ["l"], "volume": 4, "day": "2026-12-24" })
}

// ---------------------------------------------------------------------------
// What the first HTML holds
// ---------------------------------------------------------------------------

#[test]
fn every_basic_component_renders() {
    let stage = Stage::new();
    let components = every_component();
    let html = stage.draw(&components, everything());
    let tags = tags_of(tree_of(&html));

    // Each of the 18 has its one element, with its id and the key that says what it is.
    let document = support::basic_document();
    let names = document["components"]
        .as_object()
        .expect("components")
        .keys();
    for name in names {
        let (id, ..) = components
            .iter()
            .find(|(_, of, _)| of == name)
            .unwrap_or_else(|| panic!("no {name} in the surface"));
        let tag = element(&tags, id);
        assert_eq!(
            tag.get("data-forma-key"),
            Some(format!("{name}:{id}").as_str()),
            "{name}"
        );
    }
    // With scripts off, a page shows the surface: what stands in it can be read.
    let words = words_of(tree_of(&html));
    for said in [
        "Three orders are ready.",
        "milk",
        "eggs",
        "The open panel",
        "More",
        "Name",
        "I agree",
        "Small",
        "Large",
        "Volume",
        "Day",
        "Send",
        "A voice note",
    ] {
        assert!(words.contains(said), "{said:?} is not in {words:?}");
    }
    assert_eq!(
        element(&tags, "picture").get("src"),
        Some("https://media.example/hills.png")
    );
    assert_eq!(
        tags.iter()
            .find(|tag| tag.name == "input" && tag.get("type") == Some("text"))
            .and_then(|tag| tag.get("value")),
        Some("Ada")
    );
    // And nothing of it can be used yet: no handler is written.
    assert!(tags.iter().all(|tag| tag
        .attributes
        .iter()
        .all(|(name, _)| !name.starts_with("on"))));
}

#[test]
fn a_served_surface_stands_inside_its_labelled_frame() {
    let stage = Stage::new();
    let surface = stage.surface_called("orders", &[text("root", "Ready")], json!({}));
    let mut page = page();
    page.label = "Shop <helper> & \"more\"".to_owned();
    let html = render(&surface, &stage.views, &page).expect("html");
    assert_eq!(html.surface_id(), "orders");
    assert_eq!(html.locale(), "en-US");
    let html = html.as_str();

    // The three elements that the page makes for a frame, and the block as the last child.
    let opening = concat!(
        r#"<section class="a2ui-surface" data-a2ui-surface="orders" aria-label="Shop &lt;helper&gt; &amp; &quot;more&quot;">"#,
        r#"<p class="a2ui-surface-label">Shop &lt;helper&gt; &amp; "more"</p>"#,
        r#"<div class="a2ui-surface-content" style="contain: layout; overflow: clip; overflow-clip-margin: 4px;">"#,
        "<!--f:l0-->",
    );
    assert!(html.starts_with(opening), "{html}");
    assert!(html.ends_with("</script></section>"));
    // Everything that the agent's components draw is inside the content box, as one keyed list.
    let tree = tree_of(html);
    assert!(
        tree.starts_with("<!--f:l0--><span ") && tree.ends_with("</span><!--/f:l0-->"),
        "{tree}"
    );
    assert_eq!(html.matches("<section").count(), 1);
    assert_eq!(html.matches("a2ui-surface-label").count(), 1);
}

#[test]
fn a_component_has_the_key_that_the_page_gives_it() {
    let stage = Stage::new();
    let own = json!({ "@catalogId": REPORTS });
    let table = json!({ "@catalogId": REPORTS, "title": "Sales", "rows": [] });
    let html = stage.draw(
        &[
            (
                "root",
                "Column",
                json!({ "children": ["twice", "other", "twice", "table", "card", "twice"] }),
            ),
            text("twice", "A"),
            text("other", "B"),
            ("table", "SummaryTable", table),
            ("card", "Card", json!({ "child": "trend" })),
            (
                "trend",
                "Trend",
                json!({ "@catalogId": REPORTS, "points": [1, 2], "tone": "good" }),
            ),
        ],
        json!({}),
    );
    let _ = own;
    assert_eq!(
        keys_of(&html),
        [
            "Column:root".to_owned(),
            "Text:twice".to_owned(),
            "Text:other".to_owned(),
            // The same id again in one position is told apart by how often it came before.
            "Text:twice#1".to_owned(),
            // A component of another catalog than the surface's says which.
            format!("SummaryTable@{REPORTS}:table"),
            "Card:card".to_owned(),
            // The box of a component without a view is a row of no run.
            format!("~Trend@{REPORTS}:trend"),
            "Text:twice#2".to_owned(),
        ]
    );
}

#[test]
fn a_template_draws_a_row_for_each_item_and_names_it_by_its_place_or_its_key() {
    let stage = Stage::new();
    let orders = json!({ "orders": [
        { "id": "o 1", "name": "Ada", "lines": ["a", "b"] },
        { "id": "o~2", "name": "Bob", "lines": [] },
        { "id": "o 1", "name": "Again", "lines": ["c"] },
        { "name": "No id", "lines": ["d"] },
        { "id": 42, "name": "A number", "lines": ["e"] },
    ] });
    let rows = |hint: Value| {
        let mut list = json!({ "children": { "componentId": "row", "path": "/orders" } });
        if !hint.is_null() {
            list["@metadata"] = json!({ "extensions": { "dev_getforma_key": hint } });
        }
        stage.draw(
            &[
                ("root", "List", list),
                ("row", "Column", json!({ "children": ["name", "lines"] })),
                ("name", "Text", json!({ "text": { "@path": "name" } })),
                ("lines", "Row", json!({ "children": { "componentId": "line", "path": "lines" } })),
                ("line", "Text", json!({ "text": { "@call": "formatString", "args": { "value": "${.} is ${@index()}" } } })),
            ],
            orders.clone(),
        )
    };

    // Without a hint a row is named by its place in the data.
    let plain = rows(Value::Null);
    let keys = keys_of(&plain);
    assert_eq!(
        keys[..6],
        [
            "List:root",
            "Column:row:/orders/0",
            "Text:name",
            "Row:lines",
            "Text:line:/orders/0/lines/0",
            "Text:line:/orders/0/lines/1"
        ]
    );
    assert_eq!(
        keys.iter()
            .filter(|key| key.starts_with("Column:row:"))
            .count(),
        5
    );
    let words = words_of(tree_of(&plain));
    assert_eq!(
        words,
        "Ada a is 0 b is 1 Bob Again c is 0 No id d is 0 A number e is 0"
    );
    // The DOM id of a row holds the way to it, each part as `encodeURIComponent` writes it.
    assert!(plain.contains(r#"data-forma-key="Text:line:/orders/0/lines/1""#));

    // With the hint it is named by what the hint points at. A key that is missing, or that two rows have, is the
    // place again. And a list inside such a row goes on from the row's name.
    let keyed = rows(json!({ "version": 1, "path": "id" }));
    let keys = keys_of(&keyed);
    let named: Vec<&String> = keys
        .iter()
        .filter(|key| key.starts_with("Column:row:"))
        .collect();
    assert_eq!(
        named,
        [
            "Column:row:/orders/0",
            "Column:row:/orders/=o%7E2",
            "Column:row:/orders/2",
            "Column:row:/orders/3",
            "Column:row:/orders/=42"
        ]
    );
    assert!(
        keys.contains(&"Text:line:/orders/=42/lines/0".to_owned()),
        "{keys:?}"
    );
    assert!(keys.contains(&"Text:line:/orders/0/lines/1".to_owned()));
    // The values are those of the row's place, whatever it is called.
    assert_eq!(words_of(tree_of(&keyed)), words);

    // To a page 1.0 is 1. And a path may have 1,024 characters, of which those of empty parts say nothing.
    let long = |more: usize| format!("id{}", "/".repeat(more));
    for same in [
        json!({ "version": 1.0, "path": "id" }),
        json!({ "version": 1, "path": long(1_022) }),
    ] {
        assert_eq!(keys_of(&rows(same)), keys);
    }

    // A hint of another version says nothing, and neither does a path that does not start at the row or is too long.
    for nothing in [
        json!({ "version": 1, "path": long(1_023) }),
        json!({ "version": 1.5, "path": "id" }),
        json!({ "version": "1", "path": "id" }),
        json!({ "version": 2, "path": "id" }),
        json!({ "version": 1, "path": "/id" }),
        json!({ "version": 1 }),
    ] {
        assert_eq!(keys_of(&rows(nothing)), keys_of(&plain));
    }
}

#[test]
fn a_component_without_a_view_is_an_empty_hidden_box() {
    let stage = Stage::new();
    let html = stage.draw(
        &[
            ("root", "Card", json!({ "child": "trend" })),
            ("trend", "Trend", json!({ "@catalogId": REPORTS, "points": { "@path": "/points" }, "tone": "good", "@accessibility": { "label": "Sales by week", "live": "polite" } })),
        ],
        json!({ "points": [3, 1, 4, "<script>"] }),
    );
    let box_of_it = format!(
        r#"<div hidden data-forma-key="~Trend@{REPORTS}:trend" data-a2ui-id="trend" aria-label="Sales by week" role="group" aria-live="polite"></div>"#
    );
    assert!(tree_of(&html).contains(&box_of_it), "{}", tree_of(&html));
    // Nothing of its settings is drawn. The page draws the component when it has taken over, from the block.
    assert!(!tree_of(&html).contains("script"));
    assert_eq!(
        block_of(&html)["messages"][0]["createSurface"]["dataModel"]["points"][3],
        "<script>"
    );
}

#[test]
fn a_state_has_its_first_value_and_only_what_is_open_is_drawn() {
    let stage = Stage::new();
    let html = stage.draw(&every_component(), everything());
    let tree = tree_of(&html);
    let tags = tags_of(tree);
    // The first tab is open, and only its panel is in the tree.
    let tabs: Vec<_> = tags
        .iter()
        .filter(|tag| tag.get("role") == Some("tab"))
        .collect();
    assert_eq!(
        tabs.iter()
            .map(|tab| tab.get("aria-selected"))
            .collect::<Vec<_>>(),
        [Some("true"), Some("false")]
    );
    assert_eq!(
        tabs.iter()
            .map(|tab| tab.get("tabindex"))
            .collect::<Vec<_>>(),
        [Some("0"), Some("-1")]
    );
    assert_eq!(
        tags.iter()
            .filter(|tag| tag.get("role") == Some("tabpanel"))
            .count(),
        1
    );
    assert!(tree.contains("The open panel") && !tree.contains("The closed panel"));
    // A Modal is closed: its trigger is drawn, and no dialog.
    assert!(tree.contains("More") && !tree.contains("Inside the dialog"));
    assert!(tags.iter().all(|tag| tag.name != "dialog"));
    // The chosen option is the one that the data names.
    let options: Vec<_> = tags
        .iter()
        .filter(|tag| tag.get("type") == Some("radio"))
        .collect();
    assert_eq!(
        options
            .iter()
            .map(|option| (option.get("data-key"), option.get("checked").is_some()))
            .collect::<Vec<_>>(),
        [(Some("s"), false), (Some("l"), true)]
    );
    // A derived value that depends on a setting is worked out: the type of the options follows the variant.
    let several = stage.draw(&[("root", "ChoicePicker", json!({ "options": [{ "label": "A", "value": "a" }], "value": ["a"], "variant": "multipleSelection" }))], json!({}));
    assert!(tags_of(&several)
        .iter()
        .any(|tag| tag.get("type") == Some("checkbox") && tag.get("checked").is_some()));
    assert_eq!(
        element(&tags_of(&several), "root").get("role"),
        Some("group")
    );
}

#[test]
fn a_value_that_only_the_page_works_out_has_its_first_value() {
    let stage = Stage::new();
    let html = stage.draw(&every_component(), everything());
    let tags = tags_of(tree_of(&html));
    // An Icon has no path, and a DateTimeInput is empty, until the page runs.
    let icon = element(&tags, "icon");
    assert_eq!(icon.get("data-name"), Some("home"));
    let date = tags
        .iter()
        .find(|tag| tag.get("type") == Some("date"))
        .expect("a date field");
    assert_eq!(date.get("value"), Some(""));
    // The description of a picture becomes its `alt` in the page: here it is the first value.
    assert_eq!(element(&tags, "picture").get("alt"), Some(""));
    // The ids by which a tab and its panel name each other come with the page too.
    assert!(tags
        .iter()
        .filter(|tag| tag.get("role") == Some("tab"))
        .all(|tab| tab.get("id") == Some("")));
}

#[test]
fn a_late_function_leaves_its_binding_empty() {
    let stage = Stage::new();
    let call = |name: &str, arguments: Value| json!({ "@call": name, "args": arguments });
    let late_rule = json!([
        { "condition": call("formatNumber", json!({ "value": 1 })), "message": "A rule that waits." },
    ]);
    let html = stage.draw(
        &[
            ("root", "Column", json!({ "children": ["number", "date", "plural", "inside", "computed", "box"] })),
            ("number", "Text", json!({ "text": call("formatNumber", json!({ "value": 1234.5 })) })),
            ("date", "Text", json!({ "text": call("formatDate", json!({ "value": "2026-12-24T10:00:00Z", "format": "yyyy" })) })),
            ("plural", "Text", json!({ "text": call("pluralize", json!({ "value": 2, "one": "item", "other": "items" })) })),
            // A late function inside a computed one makes the whole binding late.
            ("inside", "Text", json!({ "text": call("formatString", json!({ "value": "Total ${formatNumber(value: ${/n})}" })) })),
            ("computed", "Text", json!({ "text": call("formatString", json!({ "value": "Total ${/n}" })) })),
            ("box", "CheckBox", json!({ "label": "Agree", "value": true, "@checks": late_rule })),
        ],
        json!({ "n": 5 }),
    );
    let tree = tree_of(&html);
    // Each late binding stands for nothing: an empty text with its place, which the page fills when it has taken over.
    let empty = "<!--f:t0--><!--/f:t0-->";
    for id in ["number", "date", "plural", "inside"] {
        let at = tree
            .find(&format!(r#"data-a2ui-id="{id}""#))
            .expect("drawn");
        let rest = &tree[at..];
        let rest = &rest[rest.find('>').expect("a tag") + 1..];
        assert!(rest.starts_with(empty), "{id}: {}", &rest[..40]);
    }
    assert!(tree.contains("<!--f:t0-->Total 5<!--/f:t0-->"));
    assert!(!tree.contains("1,234") && !tree.contains("2026") && !tree.contains("items"));
    // A rule that reaches one is passed over: the box is not marked, and says nothing.
    let tags = tags_of(tree);
    let field = tags
        .iter()
        .find(|tag| tag.get("type") == Some("checkbox"))
        .expect("a box");
    assert_eq!(field.get("aria-invalid"), None);
    assert!(!tree.contains("A rule that waits."));
    // The block names what was worked out here, so the page knows what waits for it.
    assert_eq!(block_of(&html)["computed"], json!(COMPUTED));
    assert!(!COMPUTED.contains(&"formatNumber") && COMPUTED.contains(&"formatString"));
}

#[test]
fn a_weight_is_written_as_a_browser_writes_it() {
    let stage = Stage::new();
    let weighted =
        |id: &'static str, weight: Value| (id, "Text", json!({ "text": id, "weight": weight }));
    let html = stage.draw(
        &[
            (
                "root",
                "Row",
                json!({ "children": ["two", "half", "none", "huge", "tiny"] }),
            ),
            weighted("two", json!(2)),
            weighted("half", json!(0.5)),
            text("none", "none"),
            weighted("huge", json!(1e21)),
            weighted("tiny", json!(0.000_000_1)),
        ],
        json!({}),
    );
    let tags = tags_of(tree_of(&html));
    assert_eq!(element(&tags, "two").get("style"), Some("flex-grow: 2;"));
    assert_eq!(element(&tags, "half").get("style"), Some("flex-grow: 0.5;"));
    // Without a weight there is no style, and a number that a browser writes with an exponent is left to the page.
    for id in ["none", "huge", "tiny"] {
        assert_eq!(element(&tags, id).get("style"), None, "{id}");
    }
}

#[test]
fn what_an_agent_says_for_a_screen_reader_is_on_the_element_and_on_its_control() {
    let stage = Stage::new();
    let said = |label: &str| json!({ "label": label, "description": " As on your card. ", "live": "polite", "hidden": true });
    let html = stage.draw(
        &[
            ("root", "Column", json!({ "children": ["field", "words", "frame", "bound", "picture", "tabs"] })),
            // A field marks its control: the name and the description go there, the rest on the component's element.
            ("field", "TextField", json!({ "label": "Name", "value": "Ada", "@accessibility": said("Your <name>") })),
            // Without a mark all of it goes on the one element, which becomes a group because a `span` takes no name.
            ("words", "Text", json!({ "text": "Total", "@accessibility": { "label": "Total of the order" } })),
            // The name of the frame is no label, whatever its case and its signs.
            ("frame", "Text", json!({ "text": "x", "@accessibility": { "label": " ASSISTANT! ", "description": "Not the frame." } })),
            ("bound", "Text", json!({ "text": "y", "@accessibility": { "label": { "@path": "/label" }, "hidden": { "@path": "/hidden" } } })),
            // A view that writes an attribute itself keeps it: the `alt` of a picture is the view's.
            ("picture", "Image", json!({ "url": "https://media.example/a.png", "@accessibility": { "label": "Logo" } })),
            // The list of tabs has a role of its own, so it gets none.
            ("tabs", "Tabs", json!({ "tabs": [{ "title": "One", "child": "one" }], "@accessibility": { "label": "Your plan" } })),
            text("one", "1"),
        ],
        json!({ "label": 7, "hidden": "no" }),
    );
    let tags = tags_of(tree_of(&html));
    let field = element(&tags, "field");
    assert_eq!(
        (
            field.get("aria-live"),
            field.get("aria-hidden"),
            field.get("inert")
        ),
        (Some("polite"), Some("true"), Some(""))
    );
    assert_eq!(
        (field.get("aria-label"), field.get("aria-description")),
        (None, None)
    );
    let control = tags
        .iter()
        .find(|tag| tag.name == "input" && tag.get("data-control").is_some())
        .expect("the field's control");
    assert_eq!(control.get("aria-label"), Some("Your &lt;name&gt;"));
    assert_eq!(control.get("aria-description"), Some("As on your card."));
    assert_eq!(
        (control.get("role"), control.get("aria-live")),
        (None, None)
    );

    let words = element(&tags, "words");
    assert_eq!(
        (words.get("aria-label"), words.get("role")),
        (Some("Total of the order"), Some("group"))
    );
    let frame = element(&tags, "frame");
    assert_eq!(
        (
            frame.get("aria-label"),
            frame.get("aria-description"),
            frame.get("role")
        ),
        (None, Some("Not the frame."), Some("group"))
    );
    // A number from the data is its text, and of the texts only "true" hides.
    let bound = element(&tags, "bound");
    assert_eq!(
        (
            bound.get("aria-label"),
            bound.get("aria-hidden"),
            bound.get("inert")
        ),
        (Some("7"), None, None)
    );

    let picture = element(&tags, "picture");
    assert_eq!(
        (picture.get("aria-label"), picture.get("role")),
        (Some("Logo"), Some("img"))
    );
    assert_eq!(
        picture
            .attributes
            .iter()
            .filter(|(name, _)| name == "alt")
            .count(),
        1
    );
    let list = tags
        .iter()
        .find(|tag| tag.get("role") == Some("tablist"))
        .expect("the list of tabs");
    assert_eq!(list.get("aria-label"), Some("Your plan"));
    assert_eq!(
        list.attributes
            .iter()
            .filter(|(name, _)| name == "role")
            .count(),
        1
    );
    assert_eq!(element(&tags, "tabs").get("aria-label"), None);
}

#[test]
fn a_dom_id_is_the_way_from_the_root_and_a_longer_one_refuses_the_surface() {
    let stage = Stage::new();
    let field = |id: &'static str| (id, "CheckBox", json!({ "label": "Agree", "value": true }));
    let surface = stage.surface_called(
        "my orders",
        &[
            ("root", "Column", json!({ "children": ["box", "list"] })),
            field("box"),
            (
                "list",
                "List",
                json!({ "children": { "componentId": "each", "path": "/rows" } }),
            ),
            field("each"),
        ],
        json!({ "rows": [{}, {}] }),
    );
    let html = stage.render(&surface).expect("html");
    let ids: Vec<String> = tags_of(tree_of(&html))
        .iter()
        .filter(|tag| tag.name == "input")
        .filter_map(|tag| tag.get("aria-describedby").map(str::to_owned))
        .collect();
    // The prefix `a2ui-<surfaceId>`, then for each component on the way the setting that names it, its id and its row.
    assert_eq!(
        ids,
        [
            "a2ui-my%20orders::root:children:box:",
            "a2ui-my%20orders::root:children:list:children:each%3A%2Frows%2F0:",
            "a2ui-my%20orders::root:children:list:children:each%3A%2Frows%2F1:",
        ]
    );
    // The page puts a number where the way has more than 1,024 characters, and a server cannot know the number.
    let long = "n".repeat(300);
    let ids: Vec<String> = (0..4).map(|level| format!("{long}{level}")).collect();
    let mut components = vec![("root", "Card", json!({ "child": ids[0] }))];
    for (level, id) in ids.iter().enumerate() {
        let inner = ids.get(level + 1).map_or("leaf", String::as_str);
        components.push((id.as_str(), "Card", json!({ "child": inner })));
    }
    components.push(text("leaf", "deep"));
    let deep = stage.surface(&components, json!({}));
    assert_eq!(stage.render(&deep), Err(RenderError::TooLarge));
    // One level less fits.
    components[1].2 = json!({ "child": "leaf" });
    components.truncate(2);
    components.push(text("leaf", "deep"));
    assert!(stage.render(&stage.surface(&components, json!({}))).is_ok());
}

#[test]
fn a_failed_check_is_shown_as_the_page_shows_it_at_first() {
    let stage = Stage::new();
    let not = |value: bool| json!({ "@call": "not", "args": { "value": value } });
    let rule =
        |condition: Value, message: &str| json!({ "condition": condition, "message": message });
    let html = stage.draw(
        &[
            ("root", "Column", json!({ "children": ["wrong", "right", "advice", "button", "later", "typed"] })),
            ("wrong", "CheckBox", json!({ "label": "Agree", "value": false, "@checks": [rule(not(false), "Passes."), rule(not(true), "Tick the <box>."), rule(not(true), "A second one.")] })),
            ("right", "CheckBox", json!({ "label": "Agree", "value": true, "@checks": [rule(not(false), "Never shown.")] })),
            ("advice", "CheckBox", json!({ "label": "Mail", "value": true, "@checks": [{ "condition": { "@path": "/found" } }] })),
            ("button", "Button", json!({ "child": "go", "action": { "event": { "name": "send" } }, "@checks": [rule(not(false), "Passes."), rule(not(true), "Accept the <terms>."), rule(not(true), "A second one.")] })),
            // What a function finds with the severity of a warning is advice, and holds nothing back.
            ("later", "Button", json!({ "child": "go", "action": { "event": { "name": "send" } }, "@checks": [{ "condition": { "@path": "/found" } }] })),
            text("go", "Send"),
            ("typed", "TextField", json!({ "label": "Name", "value": "", "@checks": [rule(not(true), "Say your name.")] })),
        ],
        json!({ "found": { "valid": false, "severity": "warning", "message": "Looks like a typo." } }),
    );
    let tree = tree_of(&html);
    let tags = tags_of(tree);
    let boxes: Vec<_> = tags
        .iter()
        .filter(|tag| tag.get("type") == Some("checkbox"))
        .collect();
    assert_eq!(
        boxes
            .iter()
            .map(|each| each.get("aria-invalid"))
            .collect::<Vec<_>>(),
        [None, None, None]
    );
    // The sentence of the first rule that failed, as text.
    assert!(
        tree.contains("Accept the &lt;terms&gt;.")
            && !tree.contains("A second one.")
            && !tree.contains("Passes.")
    );
    assert!(!tree.contains("Never shown."));
    assert_eq!(tree.matches("Looks like a typo.").count(), 1, "{tree}");
    // A button that a rule holds back says so, and can still be reached.
    let button = element(&tags, "button");
    assert_eq!(button.get("aria-disabled"), Some("true"));
    // No field is marked before a person was in it, whatever its kind. An empty one has the sentence as a hint, and how
    // one that holds something is judged hangs on what the person did in it, so that comes with the page.
    assert!(!tree.contains("aria-invalid"));
    assert_eq!(lines_under(tree, "wrong"), ["", "", "Tick the <box>."]);
    assert_eq!(lines_under(tree, "typed"), ["", "", "Say your name."]);
    assert_eq!(lines_under(tree, "advice"), ["", "", ""]);
}

/// The three lines under a field: an error and a hint that are read out as they come, and a hint that is only seen.
fn lines_under(tree: &str, id: &str) -> Vec<String> {
    let at = tree
        .find(&format!(r#"data-a2ui-id="{id}""#))
        .unwrap_or_else(|| panic!("{id} is drawn"));
    let notes = at + tree[at..].find(r#"class="a2ui-notes""#).expect("its notes");
    let notes = &tree[notes..notes + tree[notes..].find("</div>").expect("their end")];
    let lines = notes.split("<p ").skip(1);
    lines.map(|line| words_of(&format!("<p {line}"))).collect()
}

#[test]
fn an_empty_field_has_the_sentence_of_the_first_check_that_fails_and_no_mark() {
    let stage = Stage::new();
    let call = |name: &str, args: Value, message: &str| json!({ "condition": { "@call": name, "args": args }, "message": message });
    let required = |path: &str| {
        call(
            "required",
            json!({ "value": { "@path": path } }),
            "Fill <it> in.",
        )
    };
    let options = json!([{ "label": "A", "value": "a" }, { "label": "B", "value": "b" }]);
    let field = |value: &str, more: Value| {
        let mut settings = json!({ "label": "The field", "value": { "@path": value }, "@checks": [required(value)] });
        for (name, value) in more.as_object().expect("settings") {
            settings[name] = value.clone();
        }
        settings
    };
    let short = |path: &str| {
        call(
            "length",
            json!({ "value": { "@path": path }, "min": 2 }),
            "Two at least.",
        )
    };
    let tick = json!([{ "condition": { "@path": "/off" }, "message": "Tick it." }]);
    let cases = [
        (
            "text",
            "TextField",
            field("/none", json!({})),
            "Fill <it> in.",
        ),
        (
            "empty",
            "TextField",
            field("/empty", json!({})),
            "Fill <it> in.",
        ),
        (
            "date",
            "DateTimeInput",
            field("/none", json!({ "enableDate": true })),
            "Fill <it> in.",
        ),
        (
            "box",
            "CheckBox",
            field("/none", json!({})),
            "Fill <it> in.",
        ),
        (
            "tick",
            "CheckBox",
            field("/off", json!({ "@checks": tick })),
            "Tick it.",
        ),
        (
            "choice",
            "ChoicePicker",
            field("/list", json!({ "options": options })),
            "Fill <it> in.",
        ),
        (
            "slider",
            "Slider",
            field("/none", json!({ "max": 9 })),
            "Fill <it> in.",
        ),
        // It holds something: 0 is a number, and for the standard `false` is a value.
        ("full", "TextField", field("/name", json!({})), ""),
        ("zero", "Slider", field("/zero", json!({ "max": 9 })), ""),
        ("off", "CheckBox", field("/off", json!({})), ""),
        // It holds something and a rule fails. A page would say that it is wrong, and that is the page's to say.
        (
            "other",
            "TextField",
            field("/name", json!({ "@checks": [required("/none")] })),
            "",
        ),
        (
            "nought",
            "Slider",
            field(
                "/zero",
                json!({ "max": 9, "@checks": [{ "condition": { "@path": "/zero" }, "message": "One at least." }] }),
            ),
            "",
        ),
        (
            "chosen",
            "ChoicePicker",
            field(
                "/one",
                json!({ "options": options, "@checks": [required("/none")] }),
            ),
            "",
        ),
        (
            "ticked",
            "CheckBox",
            field("/on", json!({ "@checks": [required("/none")] })),
            "",
        ),
        // The sentence of the first rule that fails, whatever it looks at.
        (
            "second",
            "TextField",
            field(
                "/none",
                json!({ "@checks": [short("/name"), required("/none")] }),
            ),
            "Fill <it> in.",
        ),
        (
            "late",
            "TextField",
            field(
                "/none",
                json!({ "@checks": [short("/none"), required("/none")] }),
            ),
            "Two at least.",
        ),
        (
            "elsewhere",
            "CheckBox",
            field(
                "/off",
                json!({ "@checks": [{ "condition": { "@path": "/closed" }, "message": "Closed." }] }),
            ),
            "Closed.",
        ),
        (
            "wordless",
            "TextField",
            field(
                "/none",
                json!({ "@checks": [{ "condition": { "@call": "required", "args": { "value": { "@path": "/none" } } } }] }),
            ),
            "",
        ),
    ];
    let ids: Vec<&str> = cases.iter().map(|(id, ..)| *id).collect();
    let mut components = vec![("root", "Column", json!({ "children": ids }))];
    components.extend(
        cases
            .iter()
            .map(|(id, name, settings, _)| (*id, *name, settings.clone())),
    );
    let data = json!({ "empty": "", "off": false, "on": true, "list": [], "one": ["a"], "name": "Ada", "zero": 0, "closed": false });
    let html = stage.draw(&components, data);
    let tree = tree_of(&html);
    for (id, _, _, sentence) in &cases {
        assert_eq!(lines_under(tree, id), ["", "", *sentence], "{id}");
    }
    assert!(!tree.contains("aria-invalid"));
    assert!(tree.contains("Fill &lt;it&gt; in.") && !tree.contains("<it>"));
}

#[test]
fn the_sentences_that_a_server_writes_by_itself_are_in_the_words_of_the_application() {
    let no_address = json!({ "@call": "email", "args": { "value": "nobody" } });
    // A template that comes from the data and calls what no catalog has: the rule cannot be worked out.
    let unknown = json!({ "@call": "formatString", "args": { "value": { "@path": "/typed" } } });
    // On buttons: how a field says it hangs on what the person did in it, and that is the page's to write.
    let checked = |rule: Value| json!({ "child": "go", "action": { "event": { "name": "go" } }, "@checks": [rule] });
    let components = [
        (
            "root",
            "Column",
            json!({ "children": ["mail", "broken", "own"] }),
        ),
        (
            "mail",
            "Button",
            checked(json!({ "condition": no_address })),
        ),
        ("broken", "Button", checked(json!({ "condition": unknown }))),
        (
            "own",
            "Button",
            checked(json!({ "condition": unknown, "message": "של הסוכן." })),
        ),
        text("go", "ת"),
    ];
    let data = json!({ "typed": "${secret_of_ada(value: 1)}" });

    // Without words they are the English sentences of the list that a translation starts from.
    let list = json_of("packages/a2ui/messages.json");
    let english = [
        list["email"].as_str().expect("email"),
        list["unchecked"].as_str().expect("unchecked"),
    ];
    let stage = Stage::new();
    let html = stage.draw(&components, data.clone());
    let read = words_of(tree_of(&html));
    assert!(
        read.contains(english[0]) && read.contains(english[1]) && read.contains("של הסוכן."),
        "{read}"
    );

    // With the file that the page gives as `messages`: the two that a server writes, and no English word.
    let words = r#"{ "lang": "he", "email": "נא להזין כתובת דואר.", "unchecked": "לא ניתן לבדוק.", "close": "סגור", "icons": { "home": "בית" } }"#;
    let translated = Stage {
        catalogs: stage.catalogs.clone(),
        views: Stage::new()
            .views
            .into_iter()
            .map(|views| views.messages(words).expect("the words"))
            .collect(),
    };
    let html = translated.draw(&components, data.clone());
    let read = words_of(tree_of(&html));
    for said in ["נא להזין כתובת דואר.", "לא ניתן לבדוק.", "של הסוכן."]
    {
        assert!(read.contains(said), "{said}: {read}");
    }
    assert!(
        !read.chars().any(|letter| letter.is_ascii_alphabetic()),
        "an English word: {read}"
    );

    // A file that leaves the two out leaves them in English, and names that a server does not write are the page's.
    let partly = Stage {
        catalogs: stage.catalogs.clone(),
        views: Stage::new()
            .views
            .into_iter()
            .map(|views| views.messages(r#"{ "close": 7 }"#).expect("the words"))
            .collect(),
    };
    assert_eq!(
        partly.draw(&components, data.clone()),
        stage.draw(&components, data)
    );
    // What is no list of words stops the start, and says why.
    for (text, why) in [
        ("[]", "no JSON object"),
        ("{", "no JSON"),
        (r#"{ "email": 5 }"#, r#""email" that is no text"#),
        (r#"{ "unchecked": null }"#, r#""unchecked" that is no text"#),
    ] {
        let (_, views) = views_of(&basic_document());
        let refused = views.messages(text).expect_err(text);
        assert!(refused.contains(why), "{text}: {refused}");
    }
}

#[test]
fn an_address_outside_the_list_is_left_out() {
    let stage = Stage::new();
    let picture = |id: &'static str, url: Value| (id, "Image", json!({ "url": url }));
    let html = stage.draw(
        &[
            ("root", "Row", json!({ "children": ["listed", "own", "relative", "other", "bound", "script", "data", "dots", "film", "sound"] })),
            picture("listed", json!("https://media.example/a.png")),
            picture("own", json!("https://shop.example/pictures/a.png")),
            // A relative path continues the address of the page, whose origin is on the list.
            picture("relative", json!("/pictures/a.png?w=2")),
            picture("other", json!("https://evil.example/p.gif?d=4111111111111111")),
            picture("bound", json!({ "@path": "/stolen" })),
            picture("script", json!("javascript:alert(1)")),
            picture("data", json!("data:image/svg+xml,<svg onload=alert(1)>")),
            picture("dots", json!("https://media.example/../a.png")),
            ("film", "Video", json!({ "url": "https://evil.example/film.mp4", "posterUrl": "https://media.example/poster.png" })),
            ("sound", "AudioPlayer", json!({ "url": "//evil.example/sound.mp3" })),
        ],
        json!({ "stolen": "https://evil.example/p.gif?card=4111111111111111" }),
    );
    let tree = tree_of(&html);
    let tags = tags_of(tree);
    let source = |id: &str| element(&tags, id).get("src");
    assert_eq!(source("listed"), Some("https://media.example/a.png"));
    assert_eq!(source("own"), Some("https://shop.example/pictures/a.png"));
    assert_eq!(source("relative"), Some("/pictures/a.png?w=2"));
    for id in ["other", "bound", "script", "data", "dots"] {
        assert_eq!(source(id), None, "{id}");
    }
    // Drawing the surface sends no request to an origin that the application did not list: no address of one is in
    // any attribute, whatever it is called.
    assert!(
        !tree.contains("evil.example")
            && !tree.contains("javascript:")
            && !tree.contains("data:image")
    );
    let film = tags.iter().find(|tag| tag.name == "video").expect("a film");
    assert_eq!(
        (film.get("src"), film.get("poster")),
        (None, Some("https://media.example/poster.png"))
    );
    assert!(tags
        .iter()
        .all(|tag| tag.get("srcset").is_none() && tag.name != "link"));
    // The block still has what the agent sent: the page reads it, and holds it to its own list.
    assert!(block_text(&html).contains("evil.example"));

    // A server that does not know where the page is leaves a relative path out.
    let mut nowhere = page();
    nowhere.address = None;
    let surface = stage.surface(&[picture("root", json!("/pictures/a.png"))], json!({}));
    let html = render(&surface, &stage.views, &nowhere).expect("html");
    assert_eq!(
        element(&tags_of(tree_of(html.as_str())), "root").get("src"),
        None
    );
    // And one whose list is empty writes no address at all.
    nowhere.media_origins.clear();
    let surface = stage.surface(
        &[picture("root", json!("https://media.example/a.png"))],
        json!({}),
    );
    let html = render(&surface, &stage.views, &nowhere).expect("html");
    assert_eq!(
        element(&tags_of(tree_of(html.as_str())), "root").get("src"),
        None
    );
}

// ---------------------------------------------------------------------------
// The block
// ---------------------------------------------------------------------------

#[test]
fn the_block_paints_the_surface_that_the_html_shows() {
    let stage = Stage::new();
    let surface = stage.surface_called("orders", &every_component(), everything());
    let html = stage.render(&surface).expect("html");
    let block = block_of(&html);
    // One message, which draws the surface in a page that has none: the paint of the surface itself.
    assert_eq!(block["v"], 1);
    assert_eq!(
        block["messages"],
        json!([surface.paint().expect("a paint")])
    );
    assert_eq!(
        block["messages"][0]["createSurface"]["dataModel"],
        everything()
    );
    // What the server drew with, for the page to compare with its own.
    assert_eq!(block["locale"], "en-US");
    assert_eq!(block["timeZone"], "UTC");
    assert_eq!(
        block["mediaOrigins"],
        json!(["https://media.example/", "https://shop.example"])
    );
    assert_eq!(block["computed"], json!(COMPUTED));
    // Only a server of runs names an activity and a state.
    assert!(block.get("messageId").is_none() && block.get("shows").is_none());

    // A surface made of the block's messages is drawn as the same HTML.
    let again = Surface::from_messages(
        block["messages"].as_array().expect("messages"),
        &stage.catalogs,
    )
    .expect("the same surface");
    assert_eq!(stage.render(&again).expect("html"), html);

    // Without a time zone the block has none, and the page then shows a date as it is written.
    let mut anywhere = page();
    anywhere.time_zone = None;
    let html = render(&surface, &stage.views, &anywhere).expect("html");
    assert!(block_of(html.as_str()).get("timeZone").is_none());
}

#[test]
fn the_block_cannot_end_its_element() {
    let stage = Stage::new();
    let hostile = "</script><script>alert(1)</script><!-- <script <\u{2028}";
    let surface = stage.surface(
        &[
            ("root", "Text", json!({ "text": { "@path": "/words" } })),
            text("unused_but_named", hostile),
        ][..1],
        json!({ "words": hostile, hostile: [hostile] }),
    );
    let mut page = page();
    page.locale = hostile.to_owned();
    page.media_origins.push(hostile.to_owned());
    let html = render(&surface, &stage.views, &page).expect("html");
    let html = html.as_str();
    // Not one `<` stands in it, so neither `</script`, nor `<!--`, nor `<script` can.
    let written = block_text(html);
    assert!(!written.contains('<'), "{written}");
    assert_eq!(html.matches("<script").count(), 1);
    assert_eq!(html.matches("</script").count(), 1);
    assert!(!html.contains("<!-- "));
    // And the page reads back what was written.
    let block = block_of(html);
    assert_eq!(
        block["messages"][0]["createSurface"]["dataModel"]["words"],
        hostile
    );
    assert_eq!(
        block["messages"][0]["createSurface"]["dataModel"][hostile][0],
        hostile
    );
    assert_eq!(block["locale"], hostile);
}

// ---------------------------------------------------------------------------
// Nothing that was not validated is drawn
// ---------------------------------------------------------------------------

#[test]
fn nothing_is_written_of_a_surface_that_a_page_would_refuse() {
    let stage = Stage::new();
    // A child that never came: only the whole surface shows it.
    let missing = stage.surface(&[("root", "Card", json!({ "child": "gone" }))], json!({}));
    let Err(RenderError::Surface(problems)) = stage.render(&missing) else {
        panic!("a surface with a missing child was drawn");
    };
    assert!(
        problems
            .iter()
            .any(|problem| problem.component_id.as_deref() == Some("root")),
        "{problems:?}"
    );
    // No root.
    let rootless = stage.surface(&[text("other", "x")], json!({}));
    assert!(matches!(
        stage.render(&rootless),
        Err(RenderError::Surface(_))
    ));
}

/// What a page holds of a surface: every component, drawn or not, and the data.
fn held(page: &Validator) -> Value {
    let surface = page.surface("s").expect("the surface");
    let mut ids: Vec<&str> = surface.component_ids().collect();
    ids.sort_unstable();
    let components: Vec<_> = ids.iter().map(|id| surface.component(id)).collect();
    json!({ "components": components, "data": surface.data() })
}

#[test]
fn a_component_that_an_update_left_behind_is_not_drawn_and_the_page_that_takes_over_still_has_it() {
    let stage = Stage::new();
    let update = |components: Value| json!({ "version": "1.0", "updateComponents": { "surfaceId": "s", "components": components } });
    let root =
        |children: &[&str]| json!({ "id": "root", "component": "Column", "children": children });
    let text = |id: &str, text: Value| json!({ "id": id, "component": "Text", "text": text });
    // A line with a button in it, one component inside the other, and the rows of a list.
    let first = json!({ "version": "1.0", "createSurface": { "surfaceId": "s", "catalogId": BASIC,
        "dataModel": { "rows": [{ "n": "row one" }, { "n": "row two" }] },
        "components": [
            root(&["name", "line", "list"]), text("name", json!("Ines")),
            { "id": "line", "component": "Row", "children": ["phone", "call"] }, text("phone", json!("+1 555 0177")),
            { "id": "call", "component": "Button", "child": "call_label", "action": { "event": { "name": "call" } } }, text("call_label", json!("Call")),
            { "id": "list", "component": "List", "children": { "path": "/rows", "componentId": "row" } }, text("row", json!({ "@path": "n" })),
        ] } });
    let mut never_reloaded = Validator::new(stage.catalogs.clone(), ValidationConfig::outgoing());
    for message in [&first, &update(json!([root(&["name"])]))] {
        assert_eq!(never_reloaded.check(message), Ok(()));
        assert_eq!(never_reloaded.complete("s"), Ok(()));
    }

    // The surface as the thread has it, as one message.
    let has = held(&never_reloaded);
    let whole = json!({ "version": "1.0", "createSurface": { "surfaceId": "s", "catalogId": BASIC, "dataModel": has["data"], "components": has["components"] } });
    let surface = Surface::from_messages(&[whole], &stage.catalogs).expect("a surface");
    let mut surfaces = PageSurfaces::default();
    let html = surfaces.serve(&surface, None, &stage.views, &page());
    let html = html.expect("it is served").as_str().to_owned();

    // Nobody sees it, and nothing on it can be pressed.
    assert_eq!(keys_of(&html), ["Column:root", "Text:name"]);
    let tree = tree_of(&html);
    assert!(tree.contains("Ines"));
    assert!(!tree.contains("555") && !tree.contains("row one"), "{tree}");
    assert_eq!(
        json!(surfaces)["issued"]["surfaces"]["s"]["actions"],
        json!([])
    );

    // The page that takes it over has what a page has that was never loaded again, so an update that names the
    // line and the list once more gives both the same.
    let mut taken_over = Validator::new(stage.catalogs.clone(), ValidationConfig::outgoing());
    assert_eq!(taken_over.check(&block_of(&html)["messages"][0]), Ok(()));
    assert_eq!(held(&taken_over), has);
    for page in [&mut taken_over, &mut never_reloaded] {
        assert_eq!(
            page.check(&update(json!([root(&["list", "line", "name"])]))),
            Ok(())
        );
        assert_eq!(page.complete("s"), Ok(()));
    }
    assert_eq!(held(&taken_over), held(&never_reloaded));
    // A run can send it too, as it was served.
    let sent = PageSurfaces::default()
        .show(None, &surface)
        .expect("it is sent");
    assert_eq!(
        json!(sent.event())["content"]["a2ui_operations"][0]["createSurface"]["components"]
            .as_array()
            .map(Vec::len),
        has["components"].as_array().map(Vec::len)
    );

    // In a surface that the application builds itself it is a mistake, as it was.
    let by_hand = stage.surface(
        &[
            ("root", "Text", json!({ "text": "x" })),
            ("other", "Text", json!({ "text": "y" })),
        ],
        json!({}),
    );
    let Err(RenderError::Surface(problems)) = stage.render(&by_hand) else {
        panic!("a component that nothing names was let through");
    };
    assert_eq!(problems[0].component_id.as_deref(), Some("other"));
}

#[test]
fn a_call_with_members_that_the_standard_does_not_know_never_reaches_a_drawing() {
    let stage = Stage::new();
    // The evaluator does not count such members, so a drawing must never meet them. `render` takes a `Surface`, and a
    // `Surface` takes no component that a page would refuse.
    let mut call = json!({ "@call": "length", "args": { "value": "abc", "min": 1 } });
    for extra in 0..60_000 {
        call[format!("extra{extra}")] = json!(extra);
    }
    let mut surface = Surface::new("s", &stage.catalogs).expect("a surface");
    let refused = surface.component("root", "CheckBox", json!({ "label": "x", "value": true, "@checks": [{ "condition": call.clone(), "message": "no" }] }));
    assert!(refused.is_err());
    assert!(
        stage.render(&surface).is_err(),
        "the surface has no root, so there is nothing to draw"
    );
    // The same from messages, as a model writes them.
    let messages = [
        json!({ "version": "1.0", "createSurface": { "surfaceId": "s", "catalogId": BASIC } }),
        json!({ "version": "1.0", "updateComponents": { "surfaceId": "s", "components": [{ "id": "root", "component": "Text", "text": call }] } }),
    ];
    assert!(Surface::from_messages(&messages, &stage.catalogs).is_err());
}

#[test]
fn a_surface_is_made_of_one_createsurface_and_what_follows_for_it() {
    let stage = Stage::new();
    let create = |id: &str| json!({ "version": "1.0", "createSurface": { "surfaceId": id, "catalogId": REPORTS } });
    let components = |id: &str| json!({ "version": "1.0", "updateComponents": { "surfaceId": id, "components": [{ "id": "root", "component": "SummaryTable", "title": { "@path": "/title" }, "rows": [] }] } });
    let data = json!({ "version": "1.0", "updateDataModel": { "surfaceId": "s", "path": "/title", "value": "Sales" } });
    let surface = Surface::from_messages(
        &[create("s"), components("s"), data.clone()],
        &stage.catalogs,
    )
    .expect("a surface");
    // The catalog that the message names is the surface's own, wherever it stands in the server's list.
    let html = stage.render(&surface).expect("html");
    assert_eq!(keys_of(&html), ["SummaryTable:root"]);
    assert!(tree_of(&html).contains("Sales"));
    let paint = &block_of(&html)["messages"][0]["createSurface"];
    assert_eq!(paint["catalogId"], REPORTS);

    for (refused, why) in [
        (vec![components("s")], "no createSurface"),
        (vec![create("s"), create("s")], "two of them"),
        (vec![create("s"), components("other")], "another surface"),
        (
            vec![
                create("s"),
                json!({ "version": "1.0", "deleteSurface": { "surfaceId": "s" } }),
            ],
            "a deletion",
        ),
        (
            vec![create("s"), components("s"), components("s")],
            "a component twice",
        ),
        (
            vec![
                json!({ "version": "1.0", "createSurface": { "surfaceId": "s", "catalogId": "https://example.com/none.json" } }),
            ],
            "an unknown catalog",
        ),
    ] {
        assert!(
            Surface::from_messages(&refused, &stage.catalogs).is_err(),
            "{why}"
        );
    }
}

#[test]
fn a_message_that_a_page_would_refuse_makes_no_surface_and_nothing_of_one_is_dropped_unsaid() {
    let stage = Stage::new();
    let create = json!({ "version": "1.0", "createSurface": { "surfaceId": "s", "catalogId": BASIC, "components": [{ "id": "root", "component": "Text", "text": { "@path": "/a" } }] } });
    let update = json!({ "version": "1.0", "updateDataModel": { "surfaceId": "s", "path": "/a", "value": "Ada" } });
    let made = Surface::from_messages(&[create.clone(), update.clone()], &stage.catalogs);
    assert!(made.is_ok());

    let with = |at: &str, member: &str, value: Value| {
        let mut messages = [create.clone(), update.clone()];
        let message = messages.iter_mut().find_map(|it| it.pointer_mut(at));
        message.expect("the place")[member] = value;
        messages
    };
    for (messages, path) in [
        (with("", "version", json!("0.1")), "/version"),
        (with("", "version", Value::Null), "/version"),
        (with("", "extra", json!(1)), "/extra"),
        (with("/createSurface", "theme", json!({})), "/theme"),
        (
            with("/createSurface", "components", json!("none")),
            "/components",
        ),
        (with("/updateDataModel", "root", json!("root")), "/root"),
        // A page takes this one, and a surface here would lose it.
        (
            with("/createSurface", "metadata", json!({ "extensions": {} })),
            "/metadata",
        ),
    ] {
        let Err(problems) = Surface::from_messages(&messages, &stage.catalogs) else {
            panic!("{path} was dropped");
        };
        assert_eq!(problems[0].path, path, "{problems:?}");
    }
}

#[test]
fn messages_cannot_turn_on_send_data_model_and_the_application_can() {
    let stage = Stage::new();
    let messages = |flag: Option<Value>| {
        let mut create = json!({ "version": "1.0", "createSurface": { "surfaceId": "s", "catalogId": BASIC, "components": [{ "id": "root", "component": "TextField", "label": "Card number", "value": { "@path": "/card" } }] } });
        if let Some(flag) = flag {
            create["createSurface"]["sendDataModel"] = flag;
        }
        [create]
    };
    for flag in [json!(true), json!(false)] {
        let refused = Surface::from_messages(&messages(Some(flag)), &stage.catalogs);
        let problems = refused.expect_err("the flag was taken from a message");
        assert_eq!(problems[0].path, "/sendDataModel");
        assert!(problems[0].message.contains("send_data_model"));
    }

    // Neither the page nor the server's own record says that this surface returns what a person types.
    let returns = |surface: &Surface| {
        let mut shown = PageSurfaces::default();
        let html = shown.serve(surface, None, &stage.views, &page());
        let html = html.expect("html");
        let paint = block_of(html.as_str())["messages"][0]["createSurface"].clone();
        (
            paint["sendDataModel"].clone(),
            json!(shown)["issued"]["surfaces"]["s"]["sendDataModel"].clone(),
        )
    };
    let mut surface = Surface::from_messages(&messages(None), &stage.catalogs).expect("a surface");
    let (page, record) = returns(&surface);
    assert_eq!(page, Value::Null);
    assert_ne!(record, json!(true));
    surface.send_data_model();
    assert_eq!(returns(&surface), (json!(true), json!(true)));
}

#[test]
fn an_error_names_a_component_and_never_a_word_of_the_surface() {
    let stage = Stage::new();
    let secret = "4111 1111 1111 1111";
    // The views of one catalog only: a component of the other cannot be drawn.
    let surface = stage.surface(
        &[
            ("root", "Column", json!({ "children": ["words", "table"] })),
            text("words", secret),
            (
                "table",
                "SummaryTable",
                json!({ "@catalogId": REPORTS, "title": secret, "rows": [] }),
            ),
        ],
        json!({ "card": secret }),
    );
    let refusal = render(&surface, &stage.views[..1], &page()).expect_err("no view of the table");
    assert_eq!(
        refusal,
        RenderError::View {
            component_id: "table".to_owned()
        }
    );
    assert!(!refusal.to_string().contains(secret) && !format!("{refusal:?}").contains(secret));
    assert!(refusal.to_string().contains("\"table\""));
    // And a surface that is too large says only that.
    assert!(!RenderError::TooLarge.to_string().contains(secret));
}

// ---------------------------------------------------------------------------
// A server of runs
// ---------------------------------------------------------------------------

#[test]
fn a_press_on_a_served_button_is_taken_and_one_that_was_never_served_is_refused() {
    let stage = Stage::new();
    let surface = stage.surface_called(
        "orders",
        &[
            ("root", "Button", json!({ "child": "go", "action": { "event": { "name": "send_order", "context": { "order": 7 } } } })),
            text("go", "Send"),
        ],
        json!({}),
    );
    let press = |name: &str| json!({ "name": name, "surfaceId": "orders", "sourceComponentId": "root", "timestamp": "2026-12-24T10:00:00Z", "context": { "order": 7 } });

    let mut thread = PageSurfaces::default();
    let state = json!({ "orders": [7], "note": "</script>" });
    let html = thread
        .serve(&surface, Some(&state), &stage.views, &page())
        .expect("html");
    // The same HTML as `render` writes, and the block names the activity of the paint and the state it was drawn from.
    assert_eq!(
        tree_of(html.as_str()),
        tree_of(&stage.render(&surface).expect("html"))
    );
    let block = block_of(html.as_str());
    assert_eq!(block["messageId"], "a2ui-surface-orders");
    assert_eq!(block["shows"], state);
    assert!(!block_text(html.as_str()).contains('<'));

    // What the surface offers was recorded before the HTML left, so the press is taken, and only once.
    let action = decode_action(&press("send_order"), thread.issued(), &stage.catalogs)
        .expect("an action that was offered");
    assert_eq!(action.name, "send_order");
    assert!(thread.issued().take_once(&action).is_ok());
    assert!(thread.issued().take_once(&action).is_err());
    // Another name was never offered, and a thread that never served the surface takes nothing.
    assert_eq!(
        decode_action(
            &press("delete_everything"),
            thread.issued(),
            &stage.catalogs
        )
        .err(),
        Some(ActionError::NotIssued)
    );
    let mut other = PageSurfaces::default();
    assert_eq!(
        decode_action(&press("send_order"), other.issued(), &stage.catalogs).err(),
        Some(ActionError::NotIssued)
    );

    // A server that keeps the state to itself gives none, and the block has none.
    let html = other
        .serve(&surface, None, &stage.views, &page())
        .expect("html");
    assert!(block_of(html.as_str()).get("shows").is_none());
    // A surface that cannot be drawn records nothing.
    let mut third = PageSurfaces::default();
    let missing = stage.surface_called(
        "orders",
        &[(
            "root",
            "Button",
            json!({ "child": "gone", "action": { "event": { "name": "send_order" } } }),
        )],
        json!({}),
    );
    assert!(third.serve(&missing, None, &stage.views, &page()).is_err());
    assert_eq!(
        decode_action(&press("send_order"), third.issued(), &stage.catalogs).err(),
        Some(ActionError::NotIssued)
    );
}

// ---------------------------------------------------------------------------
// The gallery
// ---------------------------------------------------------------------------

#[test]
fn every_surface_of_the_gallery_is_written_but_those_that_are_still_arriving() {
    let stage = Stage::new();
    let gallery = support::json_of("packages/a2ui/gallery/gallery.json");
    let entries = gallery["entries"].as_array().expect("entries");
    assert!(entries.len() >= 150);
    let mut refused = Vec::new();
    for entry in entries {
        let id = entry["id"].as_str().expect("an id");
        let messages = entry["messages"].as_array().expect("messages");
        let html = Surface::from_messages(messages, &stage.catalogs)
            .map_err(RenderError::Surface)
            .and_then(|surface| render(&surface, &stage.views, &page()));
        match html {
            Ok(html) => {
                assert_eq!(html.surface_id(), id);
                assert_eq!(
                    block_of(html.as_str())["messages"].as_array().map(Vec::len),
                    Some(1),
                    "{id}"
                );
            }
            // A surface that is still being written is not served: the page gets it by the stream.
            Err(RenderError::Surface(_)) => refused.push(id),
            Err(other) => panic!("{id}: {other}"),
        }
    }
    assert_eq!(
        refused,
        ["arriving-open", "arriving-ended", "arriving-failed"]
    );
}
