//! A text that an agent wrote as Markdown (FORMA-622): what stands in its place in the first HTML. The reader is
//! held to the page's in `tests/markdown.rs`. Whether a page takes these nodes over is held in a browser, by
//! `packages/a2ui/e2e/server-parity.spec.ts`.

use std::sync::Arc;

use forma_a2ui::ssr::{markdown_drawn, RenderError, ViewError, Views};
use forma_a2ui::Catalog;
use forma_ir::parser::test_helpers::{
    build_ir_sections, build_island_table, build_slot_table, build_string_table, encode_close_tag,
    encode_open_tag,
};
use serde_json::{json, Value};

use crate::support::{basic_document, built, json_of, tags_of, tree_of, words_of, Stage, BASIC};

type Part = (&'static str, &'static str, Value);

fn text(id: &'static str, words: &str) -> Part {
    (id, "Text", json!({ "text": words }))
}

/// What stands in the element of the Text with this id.
fn inside<'h>(html: &'h str, id: &str) -> &'h str {
    let mark = format!(r#"data-a2ui-id="{id}" data-variant=""#);
    let start = html
        .find(&mark)
        .unwrap_or_else(|| panic!("no Text {id:?} in {html}"));
    let from = start + html[start..].find('>').expect("the tag ends") + 1;
    // No text holds a `span`: what an agent writes of one is escaped.
    &html[from..from + html[from..].find("</span>").expect("the element ends")]
}

/// The Text `t` alone, with these words.
fn alone(stage: &Stage, words: &str) -> String {
    let html = stage.draw(&[text("root", words)], json!({}));
    inside(tree_of(&html), "root").to_owned()
}

/// The Text in a Button, which takes no block.
fn in_a_button(stage: &Stage, words: &str) -> String {
    let button = json!({ "child": "label", "action": { "event": { "name": "go" } } });
    let html = stage.draw(
        &[("root", "Button", button), text("label", words)],
        json!({}),
    );
    inside(tree_of(&html), "label").to_owned()
}

#[test]
fn every_text_of_the_corpus_stands_in_its_place_as_on_the_page_and_counts_the_same() {
    let file = json_of("spec/agent-ui/corpus/markdown/drawn.json");
    let cases = file["cases"].as_array().expect("cases");
    assert!(cases.len() > 150);
    let mut wrong = Vec::new();
    for case in cases {
        let words = case["text"].as_str().expect("a text");
        for (place, phrasing) in [("block", false), ("phrasing", true)] {
            let (nodes, counted) = markdown_drawn(words, phrasing);
            let expected = (&case[place], &case["counted"][usize::from(phrasing)]);
            if (&nodes, &json!(counted)) != expected {
                wrong.push(format!(
                    "{words:?} as {place}\n  page:   {} {}\n  server: {nodes} {counted}",
                    expected.0, expected.1
                ));
            }
        }
    }
    assert!(
        wrong.is_empty(),
        "{} differ:\n{}",
        wrong.len(),
        wrong.join("\n")
    );
    // The corpus has a place where the two differ, one where a paragraph is no element, and one where it is.
    let has = |test: &dyn Fn(&Value) -> bool| cases.iter().any(test);
    assert!(has(&|case| case["block"] != case["phrasing"]));
    assert!(has(
        &|case| case["block"] == json!([case["text"]]) && case["tree"][0]["tag"] == "p"
    ));
    assert!(has(&|case| case["block"][0]["tag"] == "p"));
}

#[test]
fn a_heading_is_a_heading_in_the_first_html_and_words_stand_as_they_did() {
    let stage = Stage::new();
    let html = stage.draw(
        &[
            (
                "root",
                "Column",
                json!({ "children": ["title", "words", "none", "bound"] }),
            ),
            text("title", "## Your order has shipped"),
            text("words", "It left on Monday."),
            text("none", ""),
            (
                "bound",
                "Text",
                json!({ "text": { "@path": "/note" }, "variant": "caption" }),
            ),
        ],
        json!({ "note": "**3** parcels" }),
    );
    let tree = tree_of(&html);
    assert!(tree.contains(
        r#"<span class="a2ui-text" data-forma-key="Text:title" data-a2ui-id="title" data-variant="body"><h2>Your order has shipped</h2></span>"#
    ), "{tree}");
    // Nobody reads the signs.
    assert!(!tree.contains('#') && !tree.contains('*'), "{tree}");
    assert_eq!(
        words_of(tree),
        "Your order has shipped It left on Monday. 3 parcels"
    );
    // One text in the place and between the marks that the view has for it, as before.
    assert_eq!(
        inside(tree, "words"),
        "<!--f:t0-->It left on Monday.<!--/f:t0-->"
    );
    assert_eq!(inside(tree, "none"), "<!--f:t0--><!--/f:t0-->");
    // A paragraph with more than words in it is one.
    assert_eq!(inside(tree, "bound"), "<p><strong>3</strong> parcels</p>");
}

#[test]
fn every_element_of_a_text_is_written_as_the_page_draws_it() {
    let stage = Stage::new();
    let words =
        "# T\n\nA *b* **c** `d<`\n\n3. x\n4. y\n   - z\n\n```html\n<b>&amp;\n\n```\n\n###### end";
    assert_eq!(
        alone(&stage, words),
        concat!(
            "<h1>T</h1><p>A <em>b</em> <strong>c</strong> <code>d&lt;</code></p>",
            r#"<ol start="3"><li>x</li><li>y<ul><li>z</li></ul></li></ol>"#,
            "<pre><code>&lt;b&gt;&amp;amp;\n</code></pre><h6>end</h6>",
        )
    );
    // A list that begins at 1 has no number, and one at 0 has.
    assert_eq!(alone(&stage, "1. a"), "<ol><li>a</li></ol>");
    assert_eq!(alone(&stage, "0. a"), r#"<ol start="0"><li>a</li></ol>"#);
    // A block of code without a line holds nothing, and one that begins with an empty line keeps it for the parser.
    assert_eq!(alone(&stage, "```\n```"), "<pre><code></code></pre>");
    assert_eq!(
        alone(&stage, "```\n\nx\n```"),
        "<pre><code>\nx</code></pre>"
    );
    // One paragraph of words is no element: its lines without the spaces around them.
    assert_eq!(
        alone(&stage, "  one  \ntwo\n"),
        "<!--f:t0-->one\ntwo<!--/f:t0-->"
    );
    assert_eq!(alone(&stage, "5 \\* 3"), "<!--f:t0-->5 * 3<!--/f:t0-->");
    assert_eq!(alone(&stage, " \n "), "<!--f:t0--><!--/f:t0-->");
    // Two are.
    assert_eq!(alone(&stage, "one\n\ntwo"), "<p>one</p><p>two</p>");
}

#[test]
fn in_a_button_a_text_is_its_words_with_their_emphasis_and_no_block() {
    let stage = Stage::new();
    assert_eq!(
        in_a_button(&stage, "## Save"),
        "<!--f:t0-->Save<!--/f:t0-->"
    );
    assert_eq!(
        in_a_button(&stage, "## Save *now*\n\n- a\n- `b`\n\nlast"),
        "Save <em>now</em>\na\n<code>b</code>\nlast"
    );
    assert_eq!(
        in_a_button(&stage, "```\nx < y\n```"),
        "<code>x &lt; y</code>"
    );
    // Also below something else in the button, and not beside the button.
    let button = json!({ "child": "row", "action": { "event": { "name": "go" } } });
    let html = stage.draw(
        &[
            ("root", "Column", json!({ "children": ["go", "beside"] })),
            ("go", "Button", button),
            ("row", "Row", json!({ "children": ["deep"] })),
            text("deep", "# Deep\n\n1. one"),
            text("beside", "# Beside"),
        ],
        json!({}),
    );
    let tree = tree_of(&html);
    assert_eq!(inside(tree, "deep"), "<!--f:t0-->Deep\none<!--/f:t0-->");
    assert_eq!(inside(tree, "beside"), "<h1>Beside</h1>");
    let in_button =
        &tree[tree.find("<button").expect("a button")..tree.find("</button>").expect("it ends")];
    let blocks = [
        "h1", "h2", "h3", "h4", "h5", "h6", "p", "ul", "ol", "li", "pre",
    ];
    assert!(
        tags_of(in_button)
            .iter()
            .all(|tag| !blocks.contains(&tag.name.as_str())),
        "{in_button}"
    );
}

/// Markup, the end of every element that reads text, an attribute that ends early, marks of the walker, and Markdown
/// that would be an element or an address elsewhere.
const HOSTILE: [&str; 9] = [
    "# </span><script>alert(1)</script>",
    "- \"><img src=x onerror=alert(2)>\n- <!--/f:l0--><!--f:t0-->",
    "```</code></pre><script>\n</pre></span>&amp;\n```",
    "**<b onclick=\"x()\">a</b>** `</code><i>` *<u>*",
    "[click](javascript:alert(3)) ![x](https://evil.example/x.png \"t\") <a href=\"javascript:alert(4)\">a</a>",
    "1\" onload=\"x. a\n9999999999. b\n1. <ol start=\"x\" onfocus=\"y\">",
    "<h1>no</h1>\n\n<ul><li>no</li></ul>\n\n<p style=\"position:fixed\">no</p>",
    "# a\u{0}b </h1> \u{2028}</textarea></title></style>",
    "</span></div></section><script type=\"application/json\">{\"v\":1}</script>",
];

#[test]
fn nothing_of_a_hostile_text_is_an_element_or_an_attribute_but_what_markdown_makes() {
    let stage = Stage::new();
    let own = [
        "p", "h1", "h2", "h3", "h4", "h5", "h6", "ul", "ol", "li", "pre", "code", "em", "strong",
    ];
    for words in HOSTILE {
        for html in [alone(&stage, words), in_a_button(&stage, words)] {
            for tag in tags_of(&html) {
                assert!(
                    own.contains(&tag.name.as_str()),
                    "{words:?} wrote <{}> in {html}",
                    tag.name
                );
                let starts_only = tag.attributes.iter().all(|(name, value)| {
                    tag.name == "ol"
                        && name == "start"
                        && !value.is_empty()
                        && value.bytes().all(|byte| byte.is_ascii_digit())
                });
                assert!(
                    starts_only,
                    "{words:?} wrote {:?} in {html}",
                    tag.attributes
                );
            }
            // The words are all there, as text, and no address of a link or a picture is.
            assert!(
                !html.contains("javascript:alert(3)") && !html.contains("evil.example"),
                "{html}"
            );
            assert!(!html.contains('\u{0}'), "{html:?}");
        }
    }
    assert_eq!(
        alone(&stage, HOSTILE[0]),
        "<h1>&lt;/span&gt;&lt;script&gt;alert(1)&lt;/script&gt;</h1>"
    );
    assert_eq!(
        alone(&stage, HOSTILE[4]),
        "<!--f:t0-->click x &lt;a href=\"javascript:alert(4)\"&gt;a&lt;/a&gt;<!--/f:t0-->"
    );
    assert!(alone(&stage, HOSTILE[7]).starts_with("<h1>a\u{fffd}b &lt;/h1&gt;"));
    // The whole surface still has one frame, one block and its own elements.
    let html = stage.draw(&[text("root", HOSTILE[8])], json!({}));
    assert_eq!(html.matches("<script").count(), 1);
    assert_eq!(html.matches("</section>").count(), 1);
}

#[test]
fn a_surface_has_room_for_as_many_elements_of_text_as_for_components_and_a_long_text_is_not_read() {
    let stage = Stage::new();
    // Each row is an item, in one list: 9,001 elements.
    let fits = alone(&stage, &"- a\n".repeat(9_000));
    assert_eq!(fits.matches("<li>").count(), 9_000);
    // 10,000 elements and their text are more than a surface holds of text.
    let surface = stage.surface(&[text("root", &"- a\n".repeat(10_000))], json!({}));
    assert_eq!(stage.render(&surface), Err(RenderError::TooLarge));
    // Also where no element is drawn for them: the reader made them.
    let surface = stage.surface(
        &[
            ("root", "Column", json!({ "children": ["a", "b"] })),
            text("a", &"- a\n".repeat(6_000)),
            text("b", &"*a* ".repeat(6_000)),
        ],
        json!({}),
    );
    assert_eq!(stage.render(&surface), Err(RenderError::TooLarge));

    // A text of 100,000 units is read. One more, and it is drawn as it was written and counts for its length alone:
    // nine of them are drawn, where their marks would be 225,000 elements. A character past U+FFFF is two units.
    let read = format!("# \u{1f600}{}", "x".repeat(99_996));
    assert_eq!(
        alone(&stage, &read),
        format!("<h1>\u{1f600}{}</h1>", "x".repeat(99_996))
    );
    let long = format!("# \u{1f600}{}", "*a* ".repeat(24_999) + "*a*!!");
    let html = alone(&stage, &long);
    assert_eq!(html, format!("<!--f:t0-->{long}<!--/f:t0-->"));
    let many: Vec<(String, String)> = (0..9)
        .map(|index| (format!("t{index}"), long.clone()))
        .collect();
    let ids: Vec<&str> = many.iter().map(|(id, _)| id.as_str()).collect();
    let mut surface = stage.surface(&[("root", "Column", json!({ "children": ids }))], json!({}));
    for (id, words) in &many {
        surface
            .component(id, "Text", json!({ "text": words }))
            .expect("a text");
    }
    let html = stage
        .render(&surface)
        .unwrap_or_else(|error| panic!("{error}"));
    assert_eq!(tree_of(&html).matches("<!--f:t0--># ").count(), 9);
    assert!(!tree_of(&html).contains("<em>"));
}

#[test]
fn a_server_for_a_page_with_plain_text_writes_a_text_as_it_is_written() {
    let catalog = Arc::new(Catalog::from_json(&basic_document()).expect("a catalog"));
    let (server, modules) = built(BASIC);
    let views = Views::new(Arc::clone(&catalog), &server, modules).expect("views");
    let plain = Stage {
        catalogs: vec![catalog],
        views: vec![views.plain("Text").plain("Nothing")],
    };
    assert_eq!(
        alone(&plain, "## Orders *today*"),
        "<!--f:t0-->## Orders *today*<!--/f:t0-->"
    );
    assert_eq!(
        in_a_button(&plain, "## Save"),
        "<!--f:t0-->## Save<!--/f:t0-->"
    );
    // And the same server without it writes the heading.
    assert_eq!(
        alone(&Stage::new(), "## Orders *today*"),
        "<h2>Orders <em>today</em></h2>"
    );
}

/// A catalog with one component, which has one text.
fn notes() -> Arc<Catalog> {
    let text = json!({ "$ref": "common_types.json#/$defs/DynamicString" });
    let document = json!({
        "protocolVersion": "1.0",
        "catalogId": "https://example.com/catalogs/notes/v1/catalog.json",
        "components": { "Note": {
            "type": "object",
            "properties": { "component": { "const": "Note" }, "body": text, "kind": { "type": "string", "pattern": "^[ab]$" } },
            "required": ["component", "body"]
        } }
    });
    Arc::new(Catalog::from_json(&document).expect("a catalog"))
}

/// A view of `Note` that shows `body` as a text inside these elements, the outermost first, and binds these
/// attributes of the first of them to it.
fn note_view(around: &[&str], bound: &[&str], shows: bool) -> Vec<u8> {
    let mut strings: Vec<&str> = around.to_vec();
    strings.extend(bound);
    let named = strings.len();
    strings.extend(["body", "kind", "domId", "Note.tsx"]);
    let index = |at: usize| u32::try_from(at).expect("few strings");
    let mut opcodes = Vec::new();
    for tag in 0..around.len() {
        opcodes.extend(encode_open_tag(index(tag), &[]));
        if tag == 0 {
            for attribute in 0..bound.len() {
                // An attribute bound to slot 0, which is `body`.
                opcodes.push(6);
                opcodes.extend(index(around.len() + attribute).to_le_bytes());
                opcodes.extend(0_u16.to_le_bytes());
            }
        }
    }
    if shows {
        // A text bound to slot 0.
        opcodes.push(5);
        opcodes.extend(0_u16.to_le_bytes());
        opcodes.extend(0_u16.to_le_bytes());
    }
    for tag in (0..around.len()).rev() {
        opcodes.extend(encode_close_tag(index(tag)));
    }
    // What the view declares: three texts.
    let mut schema = vec![1, 0, 3, 0];
    for name in 0..3 {
        schema.extend(index(named + name).to_le_bytes());
        schema.extend(index(named + 3).to_le_bytes());
        schema.extend(1_u32.to_le_bytes());
        schema.extend(1_u32.to_le_bytes());
        schema.push(2);
    }
    let slots: Vec<(u16, u32, u8, u8, &[u8])> = (0..3_u16)
        .map(|slot| (slot, index(named + usize::from(slot)), 1, 0, &[][..]))
        .collect();
    build_ir_sections(&[
        (1, 1, &opcodes),
        (2, 1, &build_string_table(&strings)),
        (3, 1, &build_slot_table(&slots)),
        (4, 1, &build_island_table(&[])),
        (5, 1, &schema),
    ])
}

fn noted(markdown: Value, view: Vec<u8>) -> Result<Views, Vec<ViewError>> {
    Views::new(
        notes(),
        &json!({ "Note": { "markdown": markdown } }),
        vec![("Note".to_owned(), view)],
    )
}

fn refusal(views: Result<Views, Vec<ViewError>>) -> String {
    let errors = views.expect_err("these views are refused");
    assert_eq!(errors.len(), 1, "{errors:#?}");
    errors[0].to_string()
}

#[test]
fn the_note_alone_says_which_setting_of_a_catalog_is_markdown() {
    let catalog = notes();
    let views = noted(json!(["body"]), note_view(&["article", "div"], &[], true))
        .unwrap_or_else(|errors| panic!("{errors:#?}"));
    let stage = Stage {
        catalogs: vec![Arc::clone(&catalog)],
        views: vec![views],
    };
    let html = stage.draw(
        &[(
            "root",
            "Note",
            json!({ "body": "## Mine\n\n- one", "kind": "a" }),
        )],
        json!({}),
    );
    assert!(
        tree_of(&html).contains("<div><h2>Mine</h2><ul><li>one</li></ul></div></article>"),
        "{html}"
    );
    // Without the note the same view shows the text.
    let views = Views::new(
        catalog,
        &json!({}),
        vec![("Note".to_owned(), note_view(&["article", "div"], &[], true))],
    );
    let stage = Stage {
        catalogs: vec![notes()],
        views: vec![views.unwrap_or_else(|errors| panic!("{errors:#?}"))],
    };
    let html = stage.draw(
        &[("root", "Note", json!({ "body": "## Mine", "kind": "a" }))],
        json!({}),
    );
    assert!(
        tree_of(&html).contains("<div><!--f:t0-->## Mine<!--/f:t0--></div>"),
        "{html}"
    );
}

#[test]
fn a_note_on_markdown_that_a_server_cannot_keep_is_refused_at_startup() {
    let shown = || note_view(&["div"], &[], true);
    assert_eq!(
        refusal(noted(json!(["title"]), shown())),
        "Note: the notes say that \"title\" is Markdown, and it is no text setting that takes any text"
    );
    assert_eq!(
        refusal(noted(json!(["kind"]), shown())),
        "Note: the notes say that \"kind\" is Markdown, and it is no text setting that takes any text"
    );
    assert_eq!(
        refusal(noted(json!("body"), shown())),
        "Note: the notes for the server name its Markdown as something else than a list"
    );
    assert_eq!(
        refusal(noted(json!([1]), shown())),
        "Note: the notes for the server name its Markdown as something else than texts"
    );
    assert_eq!(
        refusal(noted(json!(["body"]), note_view(&["div"], &[], false))),
        "Note: the notes say that \"body\" is Markdown, and its view shows it nowhere as a text of its own"
    );
    assert_eq!(
        refusal(noted(json!(["body"]), note_view(&["div", "title"], &["title"], true))),
        "Note: its view shows \"body\" inside a title, where a browser does not leave a heading or a list, and the notes say that it is Markdown"
    );
    for inside in ["p", "table", "select", "textarea", "svg"] {
        assert_eq!(
            refusal(noted(json!(["body"]), note_view(&["div", inside, "span"], &[], true))),
            format!("Note: its view shows \"body\" inside a {inside}, where a browser does not leave a heading or a list, and the notes say that it is Markdown")
        );
    }
    // Also where the button is not the element right around it.
    for around in [&["div", "button"][..], &["BUTTON", "span"]] {
        assert_eq!(
            refusal(noted(json!(["body"]), note_view(around, &[], true))),
            "Note: its view shows \"body\" inside a button, which takes no heading and no list, and the notes say that it is Markdown"
        );
    }
    for heading in ["h1", "H3", "h6"] {
        assert_eq!(
            refusal(noted(json!(["body"]), note_view(&["div", heading], &[], true))),
            format!("Note: its view shows \"body\" in a {}, where a browser does not leave a heading, and the notes say that it is Markdown", heading.to_ascii_lowercase())
        );
    }
    // A heading further out ends nothing.
    assert!(noted(json!(["body"]), note_view(&["h2", "span"], &[], true)).is_ok());
    assert_eq!(
        refusal(noted(json!(["body"]), note_view(&["div"], &["title"], true))),
        "Note: its view binds the attribute \"title\" to \"body\", and the notes say that it is Markdown"
    );
    // The same view without the note may bind it.
    assert!(noted(json!([]), note_view(&["div"], &["title"], true)).is_ok());
}
