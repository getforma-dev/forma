//! The README of the crate: its smallest program stands here word for word, where it is compiled, and a test holds
//! what the README says that it prints. The documentation of the crate begins with the same lines, as a doctest.
#![allow(
    dead_code,
    clippy::unwrap_used,
    clippy::expect_used,
    clippy::print_stdout
)]

const README: &str = include_str!("../README.md");

/// The program of the README.
#[rustfmt::skip] // as the README has it
mod smallest {
    use std::sync::Arc;

    use forma_a2ui::basic::{Button, Column, Text, CATALOG};
    use forma_a2ui::typed::Event;
    use forma_a2ui::{diff, Catalog, Difference, Problem, Surface};
    use serde_json::json;

    /// The screen for a number of orders: a line, and a button under it.
    pub(super) fn screen(orders: u32, catalogs: &[Arc<Catalog>]) -> Result<Surface, Vec<Problem>> {
        let mut surface = Surface::new("orders", catalogs)?;
        surface
            .add("root", Column::new().children(["total", "send"]))?
            .add("total", Text::new().text(format!("{orders} orders")))?
            .add("send", Button::new().child("label").action(Event::new("send_orders")))?
            .add("label", Text::new().text("Send"))?;
        Ok(surface)
    }

    fn main() -> Result<(), Vec<Problem>> {
        // Once, when the server starts: the catalog that the page draws with.
        let document = serde_json::from_str(CATALOG).expect("the document is JSON");
        let catalogs = [Arc::new(Catalog::from_json(&document).expect("a catalog"))];

        // For a page that shows nothing yet: the whole screen, as one message.
        let shown = screen(3, &catalogs)?;
        println!("{}", json!(shown.paint()?));
        // For a page that shows it: what changed, and nothing else.
        if let Difference::Changes(messages) = diff(&shown, &screen(4, &catalogs)?)? {
            println!("{}", json!(messages));
        }
        Ok(())
    }
}

use std::sync::Arc;

use forma_a2ui::basic::CATALOG;
use forma_a2ui::{diff, Catalog, Difference};
use serde_json::json;

/// The names that the table of the README gives, each with its whole path. The compiler holds every one of them to what
/// the crate exports, and a test holds the table to this list.
macro_rules! names {
    ($($($part:ident)::+),+ $(,)?) => {
        $(
            #[allow(unused_imports)]
            use forma_a2ui::$($part)::+ as _;
        )+
        const NAMES: &[&str] = &[$(stringify!($($part)::+)),+];
    };
}

names! {
    Surface, diff, Difference, typed, typed::path, typed::Event, typed::Check,
    typed::Accessibility, dataset, Catalog, check_message, Validator, ServedCatalogs,
    decode_action, IssuedActions, read_data_model, basic, data, data::Table, data::Figure,
    build, conversation, agent, agui, eval, ssr, server, testing, testing::SurfacePage,
}

/// The code of a text, line by line, without its indentation and its empty lines.
fn lines(text: &str) -> Vec<&str> {
    text.lines()
        .map(str::trim)
        .filter(|line| !line.is_empty())
        .collect()
}

/// The block of the README that is fenced as this language and that has these words.
fn block<'a>(language: &str, with: &str) -> &'a str {
    let fence = format!("```{language}\n");
    let blocks = README.split(fence.as_str()).skip(1);
    let mut blocks = blocks.filter_map(|rest| rest.split("\n```").next());
    blocks
        .find(|block| block.contains(with))
        .unwrap_or_else(|| panic!("the README has no {language} block with {with}"))
}

#[test]
fn the_program_of_the_readme_stands_here_and_at_the_head_of_the_documentation_word_for_word() {
    let program = lines(block("rust", "fn main"));
    // `screen` is called by the test below, which the README does not say.
    let here = lines(include_str!("readme.rs"));
    let here: Vec<&str> = here
        .into_iter()
        .map(|line| line.trim_start_matches("pub(super) "))
        .collect();
    assert!(
        here.windows(program.len()).any(|window| window == program),
        "the program of the README is not in this file"
    );

    // The doctest of `src/lib.rs` is the same program. What it adds is hidden there: the lines that begin with `#`.
    let documented = include_str!("../src/lib.rs").split("//! ```\n").nth(1);
    let documented = documented.and_then(|rest| rest.split("//! ```").next());
    let documented = documented.expect("the documentation of the crate begins with a program");
    let shown: Vec<&str> = documented
        .lines()
        .map(|line| line.trim_start_matches("//!").trim())
        .filter(|line| !line.is_empty() && !line.starts_with('#'))
        .collect();
    assert_eq!(shown, program);
    // And the README has one program, so the comparison is with all of its Rust.
    assert_eq!(README.matches("```rust\n").count(), 1);
}

#[test]
fn what_the_readme_says_that_the_program_prints_is_what_its_two_calls_give() {
    let document = serde_json::from_str(CATALOG).unwrap();
    let catalogs = [Arc::new(Catalog::from_json(&document).unwrap())];
    let shown = smallest::screen(3, &catalogs).unwrap();
    let paint = json!(shown.paint().unwrap()).to_string();
    let next = smallest::screen(4, &catalogs).unwrap();
    let Difference::Changes(messages) = diff(&shown, &next).unwrap() else {
        panic!("one text changed, so the answer is a change");
    };
    let printed = format!("{paint}\n{}", json!(messages));
    assert_eq!(printed, block("text", "createSurface").trim_end());
    // The change is one component, and the paint has all four.
    assert_eq!(messages.len(), 1);
    assert!(printed.len() < 2 * paint.len());

    // What the README says of a mistake: a child that never came is found by `paint`, before anything is sent.
    let mut half = forma_a2ui::Surface::new("orders", &catalogs).unwrap();
    half.component("root", "Column", json!({ "children": ["total"] }))
        .unwrap();
    let problems = half.paint().unwrap_err();
    let sentence = problems[0].to_string();
    assert!(README.contains(&format!("`{sentence}`")), "{sentence}");
}

#[test]
fn the_table_of_the_readme_names_every_feature_and_every_module_that_the_crate_gives() {
    // It is the page of the crate, and no guide: the rule is fewer than 150 lines.
    assert!(
        README.lines().count() < 150,
        "{} lines",
        README.lines().count()
    );
    let manifest = include_str!("../Cargo.toml");
    let features = manifest.split("[features]\n").nth(1);
    let features = features
        .and_then(|rest| rest.split("\n[").next())
        .expect("the features");
    let features = features
        .lines()
        .filter_map(|line| line.split_once(" = "))
        .map(|(name, _)| name);
    let table = README.split("## What it has\n\n").nth(1);
    let table = table
        .and_then(|rest| rest.split("\n\n").next())
        .expect("the table");
    for feature in features.filter(|name| *name != "default") {
        let named = table.lines().any(|row| {
            row.split(" | ")
                .next()
                .is_some_and(|cell| cell.contains(&format!("`{feature}`")))
        });
        assert!(named, "the README has no row for the feature {feature}");
    }
    // The names of the table are those of the list above, each once, and the compiler holds that list. What the third
    // cell names is in the module of its row, except for a crate, whose name has a hyphen.
    let mut given: Vec<String> = Vec::new();
    for row in table.lines().skip(2) {
        let mut cells = row
            .split(" | ")
            .skip(1)
            .map(|cell| cell.split('`').skip(1).step_by(2));
        let names: Vec<&str> = cells.next().expect("a row has its names").collect();
        let inside = cells.next().expect("a row says what it is");
        given.extend(
            inside
                .filter(|name| !name.contains('-'))
                .map(|name| format!("{}::{name}", names[0])),
        );
        given.extend(names.into_iter().map(str::to_owned));
    }
    given.sort_unstable();
    let mut exported: Vec<String> = NAMES.iter().map(|name| name.replace(' ', "")).collect();
    exported.sort_unstable();
    assert_eq!(given, exported);
    // The number of components that the README gives for the Basic Catalog is the one of its document.
    let document: serde_json::Value = serde_json::from_str(CATALOG).unwrap();
    let components = document["components"].as_object().unwrap().len();
    assert!(
        table.contains(&format!("each of its {components} components")),
        "{components} components"
    );
    // Every example of the crate is named, with a line that says what it is for.
    for entry in std::fs::read_dir(concat!(env!("CARGO_MANIFEST_DIR"), "/examples")).unwrap() {
        let name = entry.unwrap().file_name().into_string().unwrap();
        assert!(
            README.contains(&format!("examples/{name}")),
            "the README does not name examples/{name}"
        );
    }
}

/// A heading as an address: lower case, without what is neither a letter, a digit, `_`, `-` nor a space, and a `-`
/// for each space. It is the rule that `scripts/agent-ui-guides.mjs` holds the guides to.
fn address_of(heading: &str) -> String {
    let shown = heading.replace(['`', '*'], "").to_lowercase();
    let kept = shown
        .chars()
        .filter(|letter| letter.is_alphanumeric() || "_- ".contains(*letter));
    kept.map(|letter| if letter == ' ' { '-' } else { letter })
        .collect()
}

#[test]
fn every_link_of_the_readme_leads_to_a_file_and_to_a_heading_that_is_there() {
    let folder = std::path::Path::new(env!("CARGO_MANIFEST_DIR"));
    let mut followed = 0;
    for link in README.split("](").skip(1) {
        let href = link.split(')').next().expect("a link ends");
        if href.starts_with("https://") {
            continue;
        }
        let (file, anchor) = href
            .split_once('#')
            .map_or((href, None), |(file, anchor)| (file, Some(anchor)));
        let target = folder.join(file);
        assert!(target.exists(), "{href}: there is no such file");
        if let Some(anchor) = anchor {
            let text = std::fs::read_to_string(&target).expect("a text");
            let mut headings = text.lines().filter_map(|line| {
                line.trim_start_matches('#')
                    .strip_prefix(' ')
                    .filter(|_| line.starts_with('#'))
            });
            assert!(
                headings.any(|heading| address_of(heading) == anchor),
                "{href}: there is no such heading"
            );
        }
        followed += 1;
    }
    assert!(followed >= 15, "{followed} links were followed");
    assert_eq!(
        address_of("A surface in the runs of `forma-ag-ui`"),
        "a-surface-in-the-runs-of-forma-ag-ui"
    );
    assert_eq!(
        address_of("What became of it: the outcomes"),
        "what-became-of-it-the-outcomes"
    );
}
