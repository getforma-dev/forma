//! What the builders of a catalog write, and how they are written. What they refuse at compile time is tested in
//! `src/build.rs`.

use std::fs;
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::time::{Duration, SystemTime};

use forma_a2ui::build::{builders, write_builders};
use forma_a2ui::typed::{index, path, Accessibility, Check, Event, Live, Path as DataPath};
use forma_a2ui::types::ErrorCode;
use forma_a2ui::{Catalog, Problem, Surface};
use serde_json::{json, Value};

mod basic {
    include!("../examples/builders/basic.rs");
}
mod names {
    include!("builders/names.rs");
}
/// A catalog in which nothing is required, so that no builder names what is missing.
#[deny(warnings)]
mod optional {
    include!("builders/optional.rs");
}
mod reports {
    include!("builders/reports.rs");
}

/// Each catalog whose builders are in this repository.
const KEPT: [(&str, &str); 5] = [
    (
        "../../spec/vendor/a2ui/upstream/catalogs/basic/v1/catalog.json",
        "examples/builders/basic.rs",
    ),
    (
        "../../packages/a2ui/tests/fixtures/reports/generated/catalog.json",
        "tests/builders/reports.rs",
    ),
    ("tests/builders/names.json", "tests/builders/names.rs"),
    ("tests/builders/optional.json", "tests/builders/optional.rs"),
    ("src/data/catalog.json", "examples/builders/data.rs"),
];

fn file(path: &str) -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR")).join(path)
}

fn document(path: &str) -> Value {
    let text = fs::read_to_string(file(path)).expect("the document is there");
    serde_json::from_str(&text).expect("JSON")
}

fn catalog(at: usize) -> Arc<Catalog> {
    Arc::new(Catalog::from_json(&document(KEPT[at].0)).expect("it loads"))
}

fn every() -> [Arc<Catalog>; 3] {
    [catalog(0), catalog(1), catalog(2)]
}

/// The components of a surface, as they are sent.
fn written(surface: &Surface) -> Value {
    let message = json!(surface.paint().expect("it can be painted"));
    message["createSurface"]["components"].clone()
}

/// One component as it is sent, on a surface of its own catalog.
fn one(at: usize, add: impl FnOnce(&mut Surface) -> Result<&mut Surface, Vec<Problem>>) -> Value {
    let mut surface = Surface::new("s", &[catalog(at)]).expect("the id is right");
    add(&mut surface).expect("the component is right");
    written(&surface)[0].clone()
}

fn reversed(value: &mut Value) {
    if let Some(required) = value.get_mut("required").and_then(Value::as_array_mut) {
        required.reverse();
    }
    match value {
        Value::Array(items) => items.iter_mut().for_each(reversed),
        Value::Object(members) => members.values_mut().for_each(reversed),
        _ => {}
    }
}

#[test]
fn regenerating_changes_nothing() {
    for (from, kept) in KEPT {
        let mut document = document(from);
        let kept = fs::read_to_string(file(kept)).expect("the builders are there");
        let kept = kept.replace("\r\n", "\n");
        assert!(kept.contains("::new()"), "{from}");
        let again = "write it again with `cargo run -p forma-a2ui --features build --example write_builders`";
        assert!(builders(&document).as_ref() == Ok(&kept), "{from}: {again}");
        // The order of the required settings is no change of a catalog, so it is none here.
        reversed(&mut document);
        assert!(
            builders(&document).as_ref() == Ok(&kept),
            "{from} in another order"
        );
    }
}

#[test]
fn a_build_script_writes_only_what_changed() {
    let folder = std::env::temp_dir().join(format!("forma-a2ui-builders-{}", std::process::id()));
    fs::create_dir_all(&folder).expect("a folder");
    let (from, to) = (file(KEPT[1].0), folder.join("reports.rs"));
    write_builders(&from, &to).expect("it is written");
    let text = fs::read_to_string(&to).expect("it is there");
    assert_eq!(Ok(&text), builders(&document(KEPT[1].0)).as_ref());

    let past = SystemTime::now() - Duration::from_secs(3600);
    let touched = |to: &Path| {
        fs::metadata(to)
            .and_then(|it| it.modified())
            .expect("a time")
    };
    let open = fs::File::options().write(true).open(&to).expect("it opens");
    open.set_modified(past).expect("a time");
    drop(open);
    let before = touched(&to);
    write_builders(&from, &to).expect("it is there");
    assert_eq!(touched(&to), before);
    fs::write(&to, "// edited").expect("it is written");
    write_builders(&from, &to).expect("it is written");
    assert_eq!(fs::read_to_string(&to).expect("it is there"), text);

    // The error names the document and the place in it.
    let broken = folder.join("catalog.json");
    let mut document = document(KEPT[1].0);
    document["components"]["Trend"]["patternProperties"] = json!({});
    fs::write(&broken, document.to_string()).expect("it is written");
    let error = write_builders(&broken, &to)
        .expect_err("an unknown keyword")
        .to_string();
    assert!(error.starts_with(&broken.display().to_string()), "{error}");
    assert!(
        error.contains("/components/Trend/patternProperties"),
        "{error}"
    );
    assert_eq!(fs::read_to_string(&to).expect("it is there"), text);
    let missing = write_builders(folder.join("none.json"), &to)
        .expect_err("no file")
        .to_string();
    assert!(missing.contains("none.json"), "{missing}");
    fs::remove_dir_all(&folder).expect("it goes");
}

/// It compiles, because a pattern is a text. A page would take it, and nobody could pass the rule.
#[test]
fn a_pattern_that_no_page_runs_does_not_get_into_a_surface() {
    use basic::{call, TextField};
    let field = |pattern: &str| {
        let rule = call::Regex::new().pattern(pattern).value(path("/a"));
        TextField::new()
            .label("A")
            .value(path("/a"))
            .checks([Check::new(rule)])
    };
    let mut surface = Surface::new("s", &[catalog(0)]).expect("the id is right");
    let refused = surface.add("root", field("(a+)+"));
    let problems = refused.expect_err("no page runs it");
    assert_eq!(problems[0].code, ErrorCode::ExpressionError);
    assert_eq!(problems.len(), 1);
    surface
        .add("root", field("^a+$"))
        .expect("the pattern is right");
    assert!(surface.paint().is_ok());
}

#[test]
fn a_list_says_which_member_tells_its_rows_apart_and_the_hint_stands_on_the_component_that_holds_them(
) -> Result<(), Vec<Problem>> {
    use basic::{Column, List, Text};

    let catalogs = [catalog(0)];
    let mut built = Surface::new("s", &catalogs)?;
    built
        .add("root", Column::new().children(["orders", "plain"]))?
        .add(
            "orders",
            List::new().children(path("/orders").each("order").key("id")),
        )?
        .add("plain", List::new().children(path("/orders").each("order")))?
        .add("order", Text::new().text(path("name")))?
        .data("/orders", json!([{ "id": "b", "name": "Bread" }]))?;
    let mut by_hand = Surface::new("s", &catalogs)?;
    by_hand
        .component("root", "Column", json!({ "children": ["orders", "plain"] }))?
        .component(
            "orders",
            "List",
            json!({
                "children": { "path": "/orders", "componentId": "order" },
                "@metadata": { "extensions": { "dev_getforma_key": { "version": 1, "path": "id" } } }
            }),
        )?
        .component("plain", "List", json!({ "children": { "path": "/orders", "componentId": "order" } }))?
        .component("order", "Text", json!({ "text": { "@path": "name" } }))?
        .data("/orders", json!([{ "id": "b", "name": "Bread" }]))?;
    assert_eq!(json!(built.paint()?), json!(by_hand.paint()?));
    let painted = json!(built.paint()?).to_string();
    assert_eq!(painted.matches("dev_getforma_key").count(), 1, "{painted}");
    // Children that are ids have no rows: nothing is written for them.
    let mut ids = Surface::new("s", &catalogs)?;
    let children = forma_a2ui::typed::Children::from(vec!["order"]).key("id");
    ids.add("root", Column::new().children(children))?
        .add("order", Text::new().text("One"))?;
    assert!(!json!(ids.paint()?).to_string().contains("dev_getforma_key"));
    // The hint is the component's. A template that is written into JSON by hand does not carry it to a page.
    let raw = Value::from(path("/orders").each("order").key("id"));
    let mut wrong = Surface::new("s", &catalogs)?;
    let refused = wrong.component("root", "List", json!({ "children": raw }));
    assert!(
        refused.is_err(),
        "a key inside the template is no part of the standard's template"
    );
    Ok(())
}

#[test]
fn a_surface_of_builders_is_the_one_written_by_hand() -> Result<(), Vec<Problem>> {
    use basic::{call, Button, Column, DateTimeInput, List, Slider, Text, TextField, TextVariant};

    let catalogs = [catalog(0)];
    let mut built = Surface::new("s", &catalogs)?;
    built
        .add(
            "root",
            Column::new().children(vec!["rows", "note", "when", "much", "send"]),
        )?
        .add("rows", List::new().children(path("/rows").each("row")))?
        .add(
            "row",
            Text::new()
                .text(index(1))
                .variant(TextVariant::Caption)
                .weight(2),
        )?
        .add(
            "note",
            TextField::new()
                .label("Note")
                .value(path("/note"))
                .checks([
                    Check::new(call::Required::new().value(path("/note"))).message("Say something")
                ])
                .accessibility(
                    Accessibility::new()
                        .label("Note")
                        .live(Live::Polite)
                        .hidden(false),
                ),
        )?
        .add(
            "when",
            DateTimeInput::new()
                .value(path("/at"))
                .label("Pick-up")
                .enable_date(true)
                .enable_time(true)
                .min("2026-01-01")
                .max("2026-12-31"),
        )?
        .add("much", Slider::new().value(0.5).max(1))?
        .add(
            "send",
            Button::new().child("label").action(
                Event::new("send")
                    .context("order", 7)
                    .context("note", path("/note"))
                    .user_message("Sent"),
            ),
        )?
        .add(
            "label",
            Text::new().text(call::FormatString::new().value("Send ${/n}")),
        )?;

    let mut by_hand = Surface::new("s", &catalogs)?;
    by_hand
        .component("root", "Column", json!({ "children": ["rows", "note", "when", "much", "send"] }))?
        .component("rows", "List", json!({ "children": { "componentId": "row", "path": "/rows" } }))?
        .component("row", "Text", json!({
            "text": { "@call": "@index", "args": { "offset": 1 } }, "variant": "caption", "weight": 2
        }))?
        .component("note", "TextField", json!({
            "label": "Note",
            "value": { "@path": "/note" },
            "@checks": [{
                "condition": { "@call": "required", "args": { "value": { "@path": "/note" } } },
                "message": "Say something"
            }],
            "@accessibility": { "label": "Note", "live": "polite", "hidden": false }
        }))?
        .component("when", "DateTimeInput", json!({
            "value": { "@path": "/at" }, "label": "Pick-up", "enableDate": true, "enableTime": true,
            "min": "2026-01-01", "max": "2026-12-31"
        }))?
        .component("much", "Slider", json!({ "value": 0.5, "max": 1 }))?
        .component("send", "Button", json!({
            "child": "label",
            "action": { "event": {
                "name": "send", "userMessage": "Sent", "context": { "order": 7, "note": { "@path": "/note" } }
            } }
        }))?
        .component("label", "Text", json!({
            "text": { "@call": "formatString", "args": { "value": "Send ${/n}" } }
        }))?;
    assert_eq!(written(&built), written(&by_hand));
    Ok(())
}

#[test]
fn a_button_may_call_a_function_of_the_page() {
    use basic::{call, Button, Text};
    let mut surface = Surface::new("s", &[catalog(0)]).expect("the id is right");
    let open = call::OpenUrl::new().url("https://example.com/");
    surface
        .add("root", Button::new().child("label").action(open))
        .and_then(|it| it.add("label", Text::new().text("Open")))
        .expect("both are right");
    assert_eq!(
        written(&surface)[0]["action"],
        json!({ "functionCall": { "@call": "openUrl", "args": { "url": "https://example.com/" } } })
    );
}

fn picker(mode: Option<reports::PeriodPickerMode>) -> reports::PeriodPicker {
    use reports::{PeriodPicker, PeriodPickerApply, PeriodPickerPeriods, Tone};
    // The action comes first: it carries what the settings after it are given.
    let picker = PeriodPicker::new()
        .apply(PeriodPickerApply::new().reason(path("/why")))
        .periods([PeriodPickerPeriods::new().name("May").from("2026-05-01")])
        .chosen(path("/chosen"))
        .tone(Tone::Plain);
    match mode {
        Some(mode) => picker.mode(mode),
        None => picker,
    }
}

#[test]
fn a_declared_action_binds_what_its_catalog_says_it_carries() {
    use reports::{PeriodPickerMode, SummaryTable, SummaryTableRows, SummaryTableSelect};

    // A value as it is, a path as it is, a default for what was left out, and what the caller fills in.
    let sent = one(1, |it| {
        it.add("root", picker(Some(PeriodPickerMode::Several)))
    });
    assert_eq!(
        sent["apply"],
        json!({ "event": { "name": "compare", "context": {
            "periods": { "@path": "/chosen" }, "mode": "several", "reason": { "@path": "/why" }
        } } })
    );
    let sent = one(1, |it| it.add("root", picker(None)));
    assert_eq!(sent["apply"]["event"]["context"]["mode"], "one");
    assert_eq!(sent.get("mode"), None);

    let rows = [("north", 3.5), ("south", 4.0)];
    let rows = rows.map(|(id, total)| {
        SummaryTableRows::new()
            .id(id)
            .label("A region")
            .total(total)
    });
    let table = || SummaryTable::new().title("Sales").rows(rows.clone());
    let select = || SummaryTableSelect::new().user_message("Chose a region");
    let sent = one(1, |it| {
        it.add("root", table().selected(path("/region")).select(select()))
    });
    assert_eq!(
        sent["select"],
        json!({ "event": {
            "name": "select_row", "userMessage": "Chose a region", "context": { "row": { "@path": "/region" } }
        } })
    );
    assert_eq!(
        sent["rows"][1],
        json!({ "id": "south", "label": "A region", "total": 4.0 })
    );
    // Without a value and without a default there is nothing to carry, and without the action nothing carries.
    let sent = one(1, |it| it.add("root", table().select(select())));
    assert_eq!(sent["select"]["event"].get("context"), None);
    let sent = one(1, |it| it.add("root", table().selected("north")));
    assert_eq!(sent.get("select"), None);
}

#[test]
fn what_is_of_another_catalog_names_it() {
    use basic::{call, Card, Text};
    let mut surface = Surface::new("s", &every()).expect("the id is right");
    let now = names::call::Now::new();
    surface
        .add("root", Card::new().child("trend"))
        .and_then(|it| {
            let points = call::FormatDate::new().value(now).format(path("/format"));
            it.add(
                "trend",
                reports::Trend::new()
                    .points(points)
                    .tone(reports::Tone::Good),
            )
        })
        .expect("both are right");
    let sent = written(&surface);
    assert_eq!(
        sent[0],
        json!({ "id": "root", "component": "Card", "child": "trend" })
    );
    // A call belongs to the surface's catalog and not to that of the component it stands in.
    assert_eq!(
        sent[1],
        json!({
            "id": "trend", "component": "Trend", "@catalogId": reports::CATALOG_ID, "tone": "good",
            "points": { "@call": "formatDate", "args": {
                "format": { "@path": "/format" },
                "value": { "@call": "now", "catalogId": names::CATALOG_ID }
            } }
        })
    );

    // A page that does not have the catalog gets nothing of it.
    let mut surface = Surface::new("s", &[catalog(1)]).expect("the id is right");
    let refused = surface
        .add("root", Text::new().text("x"))
        .expect_err("not here");
    assert_eq!(refused[0].code, ErrorCode::CatalogNotFound);
}

#[test]
fn what_no_type_can_say_is_found_before_it_is_sent() {
    use basic::{Slider, Tabs, TabsTabs, Text};
    let mut surface = Surface::new("s", &[catalog(0)]).expect("the id is right");
    let mut refused = |step: &dyn Fn(&mut Surface) -> Result<(), Vec<Problem>>| {
        let problems = step(&mut surface).expect_err("it is wrong");
        problems[0].path.clone()
    };
    let slider = || Slider::new().value(1).max(2);
    assert_eq!(
        refused(&|it| it.add("a", slider().steps(0)).map(drop)),
        "/components/0/steps"
    );
    assert_eq!(
        refused(&|it| it.add("a", slider().min(f64::NAN)).map(drop)),
        "/components/0/min"
    );
    let none = Vec::<TabsTabs>::new();
    assert_eq!(
        refused(&|it| it.add("a", Tabs::new().tabs(none.clone())).map(drop)),
        "/components/0/tabs"
    );
    assert_eq!(
        refused(&|it| it.add("a", Text::new().text(path("no/~2"))).map(drop)),
        "/components/0/text/@path"
    );
    // And nothing of them stays.
    surface
        .add("root", Text::new().text("x"))
        .expect("it is right");
    assert_eq!(
        written(&surface),
        json!([{ "id": "root", "component": "Text", "text": "x" }])
    );
}

#[test]
fn a_value_never_becomes_a_binding() {
    let hostile = json!({ "@path": "/secret", "list": [{ "@call": "openUrl", "@@x": 1 }] });
    let sent = one(2, |it| {
        it.add("root", names::Shape::new().anything(hostile.clone()))
    });
    assert_eq!(
        sent["anything"],
        json!({ "@@path": "/secret", "list": [{ "@@call": "openUrl", "@@@x": 1 }] })
    );
    let sent = one(1, |it| {
        let action = reports::SummaryTableSelect::new();
        let rows = Vec::<reports::SummaryTableRows>::new();
        it.add(
            "root",
            reports::SummaryTable::new()
                .title("{\"@path\":\"/x\"}")
                .rows(rows)
                .select(action),
        )
    });
    assert_eq!(sent["title"], "{\"@path\":\"/x\"}");
    let event: Value = Event::new("e").context("all", hostile).into();
    assert_eq!(event["event"]["context"]["all"]["@@path"], "/secret");
}

#[test]
fn names_that_rust_has_taken_reach_the_page_as_the_catalog_wrote_them() {
    use names::{call, Loop, Many, R1_, R2_};
    let whole = Loop::new()
        .r#type("a")
        .self_("b")
        .from("c")
        .日本("d")
        .crate_("e")
        .new_("f")
        .r#gen(true)
        .checks_(["g"])
        .accessibility_("h")
        .accessibility(Accessibility::new().description("i"))
        .add(1_u64)
        .next(2)
        .default(3)
        .is_html_text(false)
        .into("j")
        .from_str("k")
        .clone("l")
        .größe(4.5)
        .utf8_text2_go("m");
    assert_eq!(
        one(2, |it| it.add("root", whole)),
        json!({
            "id": "root", "component": "Loop", "type": "a", "self": "b", "from": "c", "日本": "d", "crate": "e",
            "new": "f", "gen": true, "checks": ["g"], "accessibility": "h", "@accessibility": { "description": "i" },
            "add": 1, "next": 2, "default": 3, "isHTMLText": false, "into": "j", "from_str": "k", "clone": "l",
            "größe": 4.5, "utf8_text2go": "m"
        })
    );
    // Components with the names of what the file itself uses, and of the prelude.
    let sent = one(2, |it| {
        it.add("root", R1_::new().child("a").of(R2_::R1))?;
        it.add(
            "a",
            names::String_::new().text(call::Loop::new().r#type("x").tone(R2_::R2).checks("y")),
        )
    });
    assert_eq!(
        sent,
        json!({ "id": "root", "component": "R1", "child": "a", "of": "r1" })
    );
    for (sent, name) in [
        (one(2, |it| it.add("root", names::Into_::new())), "Into"),
        (one(2, |it| it.add("root", names::From_::new())), "from"),
        (one(2, |it| it.add("root", names::Debug::new())), "Debug"),
        (one(2, |it| it.add("root", names::Option::new())), "Option"),
        (
            one(2, |it| it.add("root", names::Default::new())),
            "Default",
        ),
        (one(2, |it| it.add("root", names::Faq::new())), "FAQ"),
        (one(2, |it| it.add("root", names::Vec_::new())), "Vec"),
        (one(2, |it| it.add("root", names::Some_::new())), "Some"),
        (one(2, |it| it.add("root", names::None_::new())), "None"),
    ] {
        assert_eq!(sent, json!({ "id": "root", "component": name }));
    }
    let part = names::R::new().a("").b("")._3(names::R3_::A);
    assert_eq!(one(2, |it| it.add("root", part))["_3"], "a");
    let lists = names::Forms::new()
        .ts([names::T_::Cold])
        .ns(vec![names::N::Two]);
    let sent = one(2, |it| it.add("root", lists));
    assert_eq!(
        (&sent["ts"], &sent["ns"]),
        (&json!(["cold"]), &json!(["two"]))
    );
    let many = Many::new()
        .a("")
        .b("")
        .c("")
        .d("")
        .e("")
        .f("")
        .g("")
        .h("")
        .i("")
        .j("")
        .k("")
        .l("")
        .m("");
    assert_eq!(one(2, |it| it.add("root", many.weight(1)))["weight"], 1);
}

#[test]
fn a_setting_of_several_kinds_takes_each_of_them() {
    use names::{
        call, Menu, Shape, ShapeFill, ShapePoints, ShapeRatio, ShapeSize, ShapeSizeChoice,
        ShapeTwoObject, ShapeTwoObject2, R2_,
    };
    let sent = |shape: Shape, setting: &str| {
        let whole = one(2, |it| it.add("root", shape));
        whole[setting].clone()
    };
    let new = Shape::new;
    assert_eq!(sent(new().size(ShapeSizeChoice::Small), "size"), "small");
    assert_eq!(sent(new().size(3), "size"), 3);
    assert_eq!(sent(new().size(2.5), "size"), 2.5);
    assert_eq!(sent(new().fill("red"), "fill"), "red");
    assert_eq!(sent(new().fill(true), "fill"), true);
    assert_eq!(
        sent(new().points(path("/p")), "points"),
        json!({ "@path": "/p" })
    );
    let points = [names::ShapePointsObject::new().x(path("/x"))];
    assert_eq!(
        sent(new().points(points), "points"),
        json!([{ "x": { "@path": "/x" } }])
    );
    assert_eq!(
        sent(new().two(ShapeTwoObject::new().a("1")), "two"),
        json!({ "a": "1" })
    );
    assert_eq!(
        sent(new().two(ShapeTwoObject2::new().b("1")), "two"),
        json!({ "b": "1" })
    );
    assert_eq!(sent(new().tone(R2_::R1), "tone"), "r1");
    assert_eq!(
        sent(new().tone(call::Free::new().arg("a", 1)), "tone"),
        json!({ "@call": "free", "args": { "a": 1 } })
    );
    assert_eq!(
        sent(new().r#where(path("/w")), "where"),
        json!({ "@path": "/w" })
    );
    assert_eq!(
        sent(new().run(call::Now::new()), "run"),
        json!({ "@call": "now" })
    );
    assert_eq!(sent(new().lists([1, 2]), "lists"), json!([1, 2]));
    assert_eq!(sent(new().lists(vec!["a"]), "lists"), json!(["a"]));
    assert_eq!(sent(new().ratio(ShapeRatio::_16_9), "ratio"), "16:9");
    assert_eq!(sent(new().ratio(ShapeRatio::_2Xl), "ratio"), "2xl");
    assert_eq!(sent(new().ratio(ShapeRatio::Self_), "ratio"), "self");
    assert_eq!(
        sent(new().ratio(ShapeRatio::SayHi), "ratio"),
        "say \"hi\"\u{202e}"
    );
    let menu = Menu::new().text("File").more([Menu::new().text("Open")]);
    assert_eq!(
        sent(new().menu(menu), "menu"),
        json!({ "text": "File", "more": [{ "text": "Open" }] })
    );
    // Each is a type to pass around.
    let kinds: (ShapeFill, ShapeSize, ShapePoints) =
        (R2_::R2.into(), 1.into(), DataPath::into(path("/p")));
    assert_eq!(sent(new().fill(kinds.0), "fill"), "r2");
}

#[test]
fn an_object_has_every_member_that_its_catalog_gives_it() {
    use names::{Both, Forms, FormsEither, FormsExtended, FormsOneObject, FormsOneObject2, T_};
    let sent = |form: Forms, setting: &str| {
        let whole = one(2, |it| it.add("root", form));
        whole[setting].clone()
    };
    let new = Forms::new;
    // A type that holds itself, with its members in `allOf`, and by another name.
    let both = || {
        let inner = Both::new().weight(2);
        Both::new().weight(1).more([inner])
    };
    let nested = json!({ "weight": 1, "more": [{ "weight": 2 }] });
    assert_eq!(sent(new().both(both()), "both"), nested);
    assert_eq!(sent(new().also(both()), "also"), nested);
    // Members beside a reference, and nothing new beside one.
    assert_eq!(
        sent(
            new().extended(FormsExtended::new().weight(1).extra("x")),
            "extended"
        ),
        json!({ "weight": 1, "extra": "x" })
    );
    assert_eq!(sent(new().narrowed(T_::Cold), "narrowed"), "cold");
    // One object or the other, and one of which either member will do.
    assert_eq!(
        sent(new().one(FormsOneObject::new().a("x")), "one"),
        json!({ "a": "x" })
    );
    assert_eq!(
        sent(new().one(FormsOneObject2::new().b("x")), "one"),
        json!({ "b": "x" })
    );
    assert_eq!(
        sent(new().either(FormsEither::new().b("x")), "either"),
        json!({ "b": "x" })
    );
    // What only narrows a member that is there leaves the type as it is.
    let bounded = names::Common::new().weight(2);
    assert_eq!(
        sent(new().bounded(bounded), "bounded"),
        json!({ "weight": 2 })
    );
    // A type that holds itself and asks more of the one inside.
    let inner = names::ChainNext::new().text("b");
    let inner = names::ChainNext::new().text("a").next(inner);
    assert_eq!(
        sent(new().chain(names::Chain::new().next(inner)), "chain"),
        json!({ "next": { "text": "a", "next": { "text": "b" } } })
    );
    // The same as the arguments of a function, whose types stand elsewhere in the file.
    let inner = names::StepsNext::new().text("b");
    let inner = names::call::WalkNext::new()
        .text("a")
        .side(names::Steps::new().next(inner));
    let walk = names::call::Walk::new().next(inner);
    let text = one(2, |it| it.add("root", names::String_::new().text(walk)));
    assert_eq!(
        text["text"]["args"],
        json!({ "next": { "text": "a", "side": { "next": { "text": "b" } } } })
    );
}

#[test]
fn a_setting_whose_members_depend_on_a_choice_takes_every_value_that_its_catalog_allows() {
    use names::Forms;
    type Set = fn(Forms, Value) -> Forms;
    let forms: [(&str, Set, Value, Value); 6] = [
        // The setting, how it is given, what its type alone could write, and what is allowed.
        (
            "varies",
            |it, value| it.varies(value),
            json!({ "kind": "x" }),
            json!({ "kind": "x", "b": "y" }),
        ),
        (
            "referred",
            |it, value| it.referred(value),
            json!({ "weight": 1 }),
            json!({ "weight": 1, "a": "x" }),
        ),
        (
            "either_of_two",
            |it, value| it.either_of_two(value),
            json!({ "weight": 1 }),
            json!({ "weight": 1, "a": "x", "b": "y" }),
        ),
        (
            "two_choices",
            |it, value| it.two_choices(value),
            json!({ "left": "x" }),
            json!({ "left": "x", "b": "y" }),
        ),
        (
            "unnamed",
            |it, value| it.unnamed(value),
            json!({ "weight": 1 }),
            json!({ "weight": 1, "b": 2 }),
        ),
        (
            "branched",
            |it, value| it.branched(value),
            json!({ "weight": 1 }),
            json!({ "weight": 1, "a": "x" }),
        ),
    ];
    let catalogs = every();
    for (setting, set, short, whole) in forms {
        let mut surface = Surface::new("s", &catalogs).expect("a surface");
        let refused = surface.add("root", set(Forms::new(), short)).err();
        let refused = refused.unwrap_or_else(|| panic!("{setting} needs more"));
        assert!(
            refused[0].path.contains(setting),
            "{setting}: {}",
            refused[0].path
        );
        let sent = one(2, |it| it.add("root", set(Forms::new(), whole.clone())));
        assert_eq!(sent[setting], whole);
    }
}

#[test]
fn a_function_whose_arguments_depend_on_a_choice_takes_each_of_them() {
    use names::{call::Pick, String_};
    let catalogs = every();
    let mut surface = Surface::new("s", &catalogs).expect("a surface");
    let short = surface.add("root", String_::new().text(Pick::new().k("x")));
    let refused = short.expect_err("it needs one more");
    assert_eq!(refused[0].path, "/components/0/text/args");
    // Its own argument `arg` keeps a method beside the one for the others.
    let call = Pick::new().k("x").arg_("y").arg("a", "z");
    let sent = one(2, |it| it.add("root", String_::new().text(call)));
    assert_eq!(
        sent["text"]["args"],
        json!({ "k": "x", "arg": "y", "a": "z" })
    );
}

#[test]
fn a_definition_that_is_named_again_and_again_is_read_once() {
    // As deep as the loader allows, and 200 to the power of 6 ways through it.
    for keyword in ["allOf", "oneOf"] {
        let mut document = settings(json!({ "x": { "$ref": "#/$defs/D0" } }));
        for at in 0..6 {
            let next = json!({ "$ref": format!("#/$defs/D{}", at + 1) });
            document["$defs"][format!("D{at}")] = json!({ keyword: vec![next; 200] });
        }
        document["$defs"]["D6"] =
            json!({ "type": "object", "properties": { "a": { "type": "string" } } });
        let code = builders(&document).expect("it loads");
        assert!(code.contains("pub fn a(self"), "{keyword}");
    }
}

#[test]
fn a_borrowed_string_and_what_can_also_be_bound_fit_as_they_are() {
    use forma_a2ui::typed::Call;
    use names::{call, Forms};
    let name = String::from("Ada");
    let sent = one(0, |it| it.add("root", basic::Text::new().text(&name)));
    assert_eq!(sent["text"], "Ada");
    let event: Value = Event::new("e").context("n", &name).into();
    assert_eq!(event["event"]["context"]["n"], "Ada");
    let shape = names::Shape::new().fill(&name).anything(&name);
    let sent = one(2, |it| it.add("root", shape));
    assert_eq!(
        (&sent["fill"], &sent["anything"]),
        (&json!("Ada"), &json!("Ada"))
    );

    let told = Accessibility::new().label(&name);
    let sent = one(2, |it| it.add("root", Forms::new().told(told)));
    assert_eq!(sent["told"], json!({ "label": "Ada" }));
    let called = Forms::new().called(Call::from(call::Now::new()));
    let sent = one(2, |it| it.add("root", called));
    assert_eq!(sent["called"], json!({ "@call": "now" }));
}

#[test]
fn builders_with_nothing_required_have_no_warning() {
    // That it compiles is the test: see the module.
    let now: Value = forma_a2ui::typed::Call::from(optional::call::Now::new().zone("UTC")).into();
    assert_eq!(
        now,
        json!({ "@call": "now", "catalogId": optional::CATALOG_ID, "args": { "zone": "UTC" } })
    );
}

/// The smallest catalog with this component.
fn with(component: Value) -> Value {
    json!({ "protocolVersion": "1.0", "catalogId": "own", "components": { "Own": component } })
}

fn settings(settings: Value) -> Value {
    with(json!({ "type": "object", "properties": settings }))
}

#[test]
fn a_name_without_a_place_in_rust_fails_and_says_where() {
    let text = json!({ "type": "string" });
    let mut twice = with(json!({ "type": "object" }));
    twice["components"]["own"] = json!({ "type": "object" });
    let mut part = settings(json!({ "mode": { "enum": ["a"] } }));
    part["components"]["OwnMode"] = json!({ "type": "object" });
    let mut functions = with(json!({ "type": "object" }));
    let call = |name: &str| json!({ "type": "object", "returnType": "any", "properties": { "@call": { "const": name } }, "required": ["@call"] });
    functions["functions"] = json!({ "go_on": call("go_on"), "goOn": call("goOn") });
    let cases = [
        (
            settings(json!({ "_": text })),
            "/components/Own/properties/_",
            "nothing in its name",
        ),
        (
            settings(json!({ "mode": { "enum": ["a", "+"] } })),
            "/components/Own/properties/mode/enum/1",
            "nothing in its name",
        ),
        (
            settings(json!({ "mode": { "enum": [""] } })),
            "/components/Own/properties/mode/enum/0",
            "nothing in its name",
        ),
        (
            settings(json!({ "fooBar": text, "foo_bar": text })),
            "/components/Own/properties/foo_bar",
            "`foo_bar`, which /components/Own/properties/fooBar has",
        ),
        (
            settings(json!({ "type": text, "type_": text })),
            "/components/Own/properties/type_",
            "`r#type`",
        ),
        (
            settings(json!({ "mode": { "enum": ["m", "l", "M"] } })),
            "/components/Own/properties/mode/enum/2",
            "`M`, which /components/Own/properties/mode/enum/0 has",
        ),
        (twice, "/components/own", "`Own`, which /components/Own has"),
        (
            part,
            "/components/Own/properties/mode",
            "`OwnMode`, which /components/OwnMode has",
        ),
        (
            functions,
            "/functions/go_on",
            "`GoOn`, which /functions/goOn has",
        ),
    ];
    for (document, path, says) in cases {
        assert!(
            Catalog::from_json(&document).is_ok(),
            "{path}: only Rust has a problem with it"
        );
        let error = builders(&document).expect_err(path);
        assert_eq!(error.path, path);
        assert!(error.message.contains(says), "{path}: {}", error.message);
    }
}

#[test]
fn what_the_loader_refuses_is_refused_here_in_the_same_words() {
    let folder = file("../../spec/vendor/a2ui/upstream/conformance/test_data/catalogs");
    let mut loaded = 0;
    let mut refused = 0;
    for entry in fs::read_dir(folder).expect("the suites are there") {
        let text = fs::read_to_string(entry.expect("a file").path()).expect("it is text");
        let Ok(document) = serde_json::from_str::<Value>(&text) else {
            continue;
        };
        match (Catalog::from_json(&document), builders(&document)) {
            (Ok(catalog), Ok(code)) => {
                loaded += 1;
                for name in catalog.components().keys() {
                    assert!(
                        code.contains(&format!("NAME: &'static str = {name:?}")),
                        "{name}"
                    );
                }
            }
            (Err(loader), Err(here)) => {
                refused += 1;
                assert_eq!(here, loader);
            }
            (loader, here) => panic!("{:?} against {:?}", loader.err(), here.err()),
        }
    }
    assert!(
        loaded >= 10 && refused >= 5,
        "{loaded} loaded, {refused} refused"
    );

    let unknown = settings(json!({ "a": { "type": "string", "contains": {} } }));
    let error = builders(&unknown).expect_err("an unknown keyword");
    assert_eq!(error.path, "/components/Own/properties/a/contains");
    assert_eq!(Some(error), Catalog::from_json(&unknown).err());
}

#[test]
fn the_catalogs_sentences_are_text_and_never_code() {
    let code = fs::read_to_string(file("tests/builders/names.rs")).expect("the builders are there");
    let comments: Vec<&str> = code
        .lines()
        .filter_map(|it| it.trim_start().strip_prefix("///"))
        .collect();
    assert!(comments.contains(&" compile_error!(\"a catalog's text was compiled\");"));
    assert!(comments.contains(&" let indented = \"code\";"));
    assert!(comments.contains(&" panic!(\"a catalog's text was run\");"));
    for comment in comments {
        // rustdoc compiles what is in a fence or indented by four.
        assert!(
            !comment.trim().starts_with("```") && !comment.starts_with("   "),
            "{comment}"
        );
        assert!(!comment.trim().starts_with(['~', '#']), "{comment}");
        assert!(!comment.contains(['\u{202e}', '\r']), "{comment:?}");
    }
    assert!(code.contains(r"\[a link\]\[x\], \<b\>markup\</b\> and https\://example.com/a_b."));

    // Whatever a catalog writes stands in a comment or in a string.
    for line in code.lines().filter(|it| it.contains("pub fn evil")) {
        let line = line.trim_start();
        assert!(
            line.starts_with("///") || line.matches('"').count() >= 2,
            "{line}"
        );
    }
    let sent = one(2, |it| {
        let go = names::HostileGo::new().why_pub_fn_evil("x");
        it.add("root", names::Hostile::new().go(go))
    });
    assert_eq!(
        sent["go"]["event"],
        json!({ "name": "\"); }\n} pub fn evil() {} // `", "context": {
            "a`\n} pub fn evil() {}": "\"); } pub fn evil() {}",
            "why\n} pub fn evil() {}": "x",
            "most": 3_000_000_000_i64,
            // The default of a shared type, and one that is a list. `bare` has none.
            "tone": "warm",
            "tags": ["@path", "a"]
        } })
    );

    // The sentence of a setting is there, and a function only an agent may call is not.
    let basic =
        fs::read_to_string(file("examples/builders/basic.rs")).expect("the builders are there");
    assert!(basic.contains("/// The text label for the input field."));
    assert!(basic.contains("When it is left out: `\"body\"`."));
    assert!(!code.contains("secret"));
}
