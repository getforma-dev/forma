//! What a server holds of each surface, and what it therefore never sends.
#![allow(clippy::print_stdout)] // the times are part of the report

use std::fs;
use std::path::Path;
use std::sync::Arc;
use std::time::{Duration, Instant};

use forma_a2ui::{refusal_of, Catalog, Problem, SurfaceState, ValidationConfig, Validator};
use serde_json::{json, Value};

fn load(document: &Value) -> Arc<Catalog> {
    Arc::new(Catalog::from_json(document).unwrap_or_else(|error| panic!("{error}")))
}

/// Boxes, texts, and a grid that takes nothing but cells.
fn catalog() -> Arc<Catalog> {
    let children = json!({ "$ref": "common_types.json#/$defs/ChildList" });
    load(&json!({
        "protocolVersion": "1.0", "catalogId": "own",
        "components": {
            "Box": { "type": "object", "properties": { "children": children } },
            "Text": { "type": "object", "properties": { "text": { "$ref": "common_types.json#/$defs/DynamicString" } }, "required": ["text"] },
            "Grid": { "type": "object", "allowedChildren": ["Cell"], "properties": { "children": children } },
            "Cell": { "type": "object", "allowedParents": ["Grid"] }
        }
    }))
}

fn validator() -> Validator {
    Validator::new(vec![catalog()], ValidationConfig::outgoing())
}

fn text(id: &str, text: &str) -> Value {
    json!({ "id": id, "component": "Text", "text": text })
}

fn boxed(id: &str, children: &Value) -> Value {
    json!({ "id": id, "component": "Box", "children": children })
}

fn create(id: &str, components: &Value) -> Value {
    let body = json!({ "surfaceId": id, "catalogId": "own", "components": components });
    json!({ "version": "1.0", "createSurface": body })
}

fn update(components: &Value) -> Value {
    let body = json!({ "surfaceId": "s", "components": components });
    json!({ "version": "1.0", "updateComponents": body })
}

fn write(path: &str, value: &Value) -> Value {
    let body = json!({ "surfaceId": "s", "path": path, "value": value });
    json!({ "version": "1.0", "updateDataModel": body })
}

fn delete(id: &str) -> Value {
    json!({ "version": "1.0", "deleteSurface": { "surfaceId": id } })
}

/// A surface `s` with a root that holds `a`, and some data.
fn surface() -> Validator {
    let mut validator = validator();
    let mut message = create(
        "s",
        &json!([boxed("root", &json!(["a"])), text("a", "one")]),
    );
    message["createSurface"]["dataModel"] = json!({ "n": 1, "rows": [1, 2] });
    assert_eq!(validator.check(&message), Ok(()));
    validator
}

/// `code path component`, for each problem.
fn seen(result: Result<(), Vec<Problem>>) -> Vec<String> {
    let problems = result.err().unwrap_or_default();
    let written = problems.iter().map(|problem| {
        let code = json!(problem.code);
        let id = problem.component_id.as_deref().unwrap_or("-");
        format!(
            "{} {} {id}",
            code.as_str().unwrap_or_default(),
            problem.path
        )
    });
    written.collect()
}

/// Everything a surface shows of itself.
fn whole(surface: &SurfaceState) -> Value {
    let mut ids: Vec<&str> = surface.component_ids().collect();
    ids.sort_unstable();
    let components: Vec<_> = ids.iter().map(|id| surface.component(id)).collect();
    json!({ "catalog": surface.catalog_id(), "components": components, "data": surface.data() })
}

#[test]
fn a_component_outside_the_catalog_is_never_sent() {
    let rows = [
        (
            json!({ "id": "a", "component": "Iframe" }),
            "VALIDATION_FAILED /components/0/component a",
        ),
        (
            json!({ "id": "a", "component": "Text", "text": "x", "src": "x" }),
            "VALIDATION_FAILED /components/0/src a",
        ),
        (
            json!({ "id": "a", "component": "Text", "text": { "@call": "run" } }),
            "VALIDATION_FAILED /components/0/text a",
        ),
        (
            json!({ "id": "a", "component": "Text", "text": "x", "@catalogId": "https://evil.example/c.json" }),
            "CATALOG_NOT_FOUND /components/0 a",
        ),
    ];
    let configs = [
        ValidationConfig::outgoing(),
        ValidationConfig::strict(),
        ValidationConfig::forma(),
    ];
    for config in configs {
        for (component, expected) in &rows {
            let mut validator = Validator::new(vec![catalog()], config);
            assert_eq!(
                validator.check(&create("s", &json!([text("root", "x")]))),
                Ok(())
            );
            let before = whole(validator.surface("s").expect("the surface"));
            // One good component does not carry a bad one with it.
            let message = update(&json!([component, text("root", "new")]));
            assert_eq!(seen(validator.check(&message)), [*expected]);
            assert_eq!(whole(validator.surface("s").expect("the surface")), before);

            let created = seen(validator.check(&create("t", &json!([component]))));
            assert_eq!(created, [*expected]);
            assert!(validator.surface("t").is_none());
        }
        let mut validator = Validator::new(vec![catalog()], config);
        let mut message = create("s", &json!([text("root", "x")]));
        message["createSurface"]["catalogId"] = json!("https://evil.example/c.json");
        assert_eq!(
            seen(validator.check(&message)),
            ["CATALOG_NOT_FOUND /catalogId -"]
        );
        assert!(validator.surface("s").is_none());
    }
}

#[test]
fn a_refused_message_leaves_the_surface_as_it_was() {
    let nine_thousand: Vec<Value> = (0..9_998).map(|index| json!(format!("c{index}"))).collect();
    let refused = [
        update(&json!([
            text("a", "two"),
            text("b", "x"),
            text("a", "three")
        ])),
        update(&json!([
            text("a", "two"),
            boxed("root", &json!(["b"])),
            boxed("b", &json!(["root"]))
        ])),
        update(
            &json!([boxed("root", &json!([])), boxed("a", &json!(["c"])), { "id": "c", "component": "Cell" }]),
        ),
        update(
            &json!([text("a", "two"), { "id": "root", "component": "Text", "text": { "@call": "@index" } }]),
        ),
        update(&json!([
            boxed("root", &Value::Array(nine_thousand)),
            text("b", "x")
        ])),
        write("/n/x", &json!(1)),
        write("/new/list/10001", &json!(1)),
        write("/rows/x", &json!(1)),
        write("/a", &json!({ "deep": { "__proto__": 1 } })),
        create("s", &json!([text("root", "again")])),
    ];
    let mut tried = surface();
    let untouched = surface();
    let before = whole(untouched.surface("s").expect("the surface"));
    for message in &refused {
        assert_eq!(seen(tried.check(message)).len(), 1, "{message}");
        assert_eq!(whole(tried.surface("s").expect("the surface")), before);
    }

    // What is not shown is as it was too: every later message gets the answer of a surface that never saw them.
    let later = [
        update(&json!([boxed("b", &json!(["root"]))])),
        update(&json!([boxed("a", &json!(["b"]))])),
        update(&json!([boxed("root", &json!(["c"])), text("c", "x")])),
        write("/new", &json!({ "list": 1 })),
    ];
    let mut untouched = untouched;
    for message in &later {
        assert_eq!(tried.check(message), untouched.check(message), "{message}");
    }
    assert_eq!(tried.complete("s"), untouched.complete("s"));
    assert_eq!(
        whole(tried.surface("s").expect("the surface")),
        whole(untouched.surface("s").expect("the surface"))
    );
}

/// Small numbers in a fixed order that has no pattern.
struct Chance(u32);

impl Chance {
    fn below(&mut self, most: usize) -> usize {
        self.0 = self.0.wrapping_mul(1_103_515_245).wrapping_add(12_345);
        usize::try_from(self.0 >> 16).unwrap_or(0) % most
    }

    fn pick<'a>(&mut self, all: &[&'a str]) -> &'a str {
        all[self.below(all.len())]
    }

    fn component(&mut self) -> Value {
        const IDS: [&str; 6] = ["root", "a", "b", "c", "d", "e"];
        let id = self.pick(&IDS);
        match self.below(6) {
            0 => text(id, "x"),
            1 => json!({ "id": id, "component": "Text", "text": { "@call": "@index" } }),
            2 => json!({ "id": id, "component": "Cell" }),
            3 => {
                let list = json!({ "componentId": self.pick(&IDS), "path": self.pick(&["/rows", "rows"]) });
                boxed(id, &list)
            }
            kind => {
                let children: Vec<&str> = (0..self.below(4)).map(|_| self.pick(&IDS)).collect();
                let kind = if kind == 4 { "Grid" } else { "Box" };
                json!({ "id": id, "component": kind, "children": children })
            }
        }
    }

    fn message(&mut self) -> Value {
        if self.below(4) == 0 {
            let path = self.pick(&[
                "/rows",
                "/rows/3",
                "/rows/0/rows",
                "/rows/0",
                "/n/x",
                "/rows/120",
            ]);
            let value = match self.below(4) {
                0 => Value::Null,
                1 => json!(1),
                2 => json!([{}, 1]),
                _ => json!(vec![0; 101]),
            };
            return write(path, &value);
        }
        let components: Vec<Value> = (0..=self.below(3)).map(|_| self.component()).collect();
        update(&Value::Array(components))
    }
}

/// The tree keeps counts from one message to the next. They must be those of a surface that got only the
/// messages that were taken, and of one that got all of it at once.
#[test]
fn what_is_kept_between_messages_is_what_a_fresh_look_would_find() {
    let mut chance = Chance(7);
    let (mut taken, mut refused) = (0, 0);
    for _ in 0..400 {
        let start = create("s", &json!([text("root", "x")]));
        let (mut all, mut good) = (validator(), validator());
        assert_eq!((all.check(&start), good.check(&start)), (Ok(()), Ok(())));
        for _ in 0..12 {
            let message = chance.message();
            let again = all.clone().check(&message);
            let answer = all.check(&message);
            assert_eq!(answer, again, "{message}");
            assert_eq!(answer, good.clone().check(&message), "{message}");
            if answer.is_ok() {
                taken += 1;
                assert_eq!(good.check(&message), Ok(()));
            } else {
                refused += 1;
            }

            let held = all.surface("s").expect("the surface");
            let components: Vec<_> = held.component_ids().map(|id| held.component(id)).collect();
            let mut at_once = create("s", &json!(components));
            at_once["createSurface"]["dataModel"] = held.data();
            let mut fresh = validator();
            assert_eq!(fresh.check(&at_once), Ok(()), "{at_once}");
            let next = chance.message();
            assert_eq!(
                all.clone().check(&next).is_ok(),
                fresh.check(&next).is_ok(),
                "{next}"
            );
        }
        assert_eq!(all.complete("s"), good.complete("s"));
    }
    println!("{taken} messages taken, {refused} refused");
    assert!(taken > 1_000 && refused > 1_000);
}

#[test]
fn a_run_may_be_incomplete_until_it_closes() {
    let mut validator = validator();
    let start = create(
        "s",
        &json!([boxed("a", &json!(["b", "c"])), text("lost", "x")]),
    );
    assert_eq!(validator.check(&start), Ok(()));
    // Without a root nothing is reached, so the lost one is not named yet.
    assert_eq!(
        seen(validator.clone().complete("s")),
        ["INTEGRITY_ERROR  root", "INTEGRITY_ERROR  a"]
    );
    let root = update(&json!([boxed("root", &json!(["a"])), text("b", "x")]));
    assert_eq!(validator.check(&root), Ok(()));
    let problems = validator
        .clone()
        .complete("s")
        .expect_err("a child and a lost component");
    let says: Vec<&str> = problems.iter().map(|it| it.message.as_str()).collect();
    assert_eq!(
        says,
        [
            "Dangling reference: component 'a' references non-existent component 'c' in field 'children[1]'.",
            "Component 'lost' is not reachable from 'root'.",
        ]
    );
    assert!(problems.iter().all(|it| it.surface_id == "s"));

    let rest = update(&json!([
        text("c", "x"),
        boxed("root", &json!(["a", "lost"]))
    ]));
    assert_eq!(validator.check(&rest), Ok(()));
    assert_eq!(validator.complete("s"), Ok(()));

    // With the strict settings no message may leave the tree open.
    let mut strict = Validator::new(vec![catalog()], ValidationConfig::strict());
    assert_eq!(
        seen(strict.check(&start)),
        ["INTEGRITY_ERROR /components root"]
    );
    assert!(strict.surface("s").is_none());
}

#[test]
fn a_component_that_a_later_message_left_behind_is_no_problem() {
    let mut validator = surface();
    assert_eq!(validator.complete("s"), Ok(()));
    let swapped = update(&json!([boxed("root", &json!(["b"])), text("b", "x")]));
    assert_eq!(validator.check(&swapped), Ok(()));
    assert_eq!(validator.complete("s"), Ok(()));
    // Also when it came in the same run. One that never had a place is a problem.
    let added = update(&json!([
        boxed("b", &json!(["c"])),
        text("c", "x"),
        text("lost", "x")
    ]));
    let taken_out = update(&json!([boxed("root", &json!([]))]));
    assert_eq!(validator.check(&added), Ok(()));
    assert_eq!(validator.check(&taken_out), Ok(()));
    assert_eq!(seen(validator.complete("s")), ["INTEGRITY_ERROR  lost"]);
    // The next run is not asked about it again.
    assert_eq!(validator.complete("s"), Ok(()));
}

#[test]
fn a_deleted_surface_is_forgotten() {
    let mut validator = surface();
    assert_eq!(validator.check(&delete("s")), Ok(()));
    assert!(validator.surface("s").is_none());
    assert_eq!(validator.complete("s"), Ok(()));
    let late = update(&json!([text("a", "late")]));
    assert_eq!(seen(validator.check(&late)), ["INTEGRITY_ERROR  -"]);
    assert_eq!(
        seen(validator.check(&write("/n", &json!(1)))),
        ["INTEGRITY_ERROR  -"]
    );
    // Deleting twice is safe, and the new surface has nothing of the old one.
    assert_eq!(validator.check(&delete("s")), Ok(()));
    assert_eq!(
        validator.check(&create("s", &json!([text("root", "x")]))),
        Ok(())
    );
    let again = validator.surface("s").expect("the new surface");
    assert_eq!(whole(again)["data"], json!({}));
    assert_eq!(again.component_ids().collect::<Vec<_>>(), ["root"]);
}

#[test]
fn the_33rd_surface_and_the_10_001st_component_are_refused() {
    let mut validator = validator();
    let root = json!([text("root", "x")]);
    for index in 0..32 {
        assert_eq!(
            validator.check(&create(&format!("s{index}"), &root)),
            Ok(())
        );
    }
    let one_more = create("s", &root);
    assert_eq!(seen(validator.check(&one_more)), ["INTEGRITY_ERROR  -"]);
    // One that is deleted makes room.
    assert_eq!(validator.check(&delete("s7")), Ok(()));
    assert_eq!(validator.check(&one_more), Ok(()));

    // A child that is named counts before it comes, and after it was left behind.
    let mut validator = surface();
    let named: Vec<String> = (0..9_998).map(|index| format!("c{index}")).collect();
    assert_eq!(
        validator.check(&update(&json!([boxed("root", &json!(named))]))),
        Ok(())
    );
    assert_eq!(
        validator.check(&update(&json!([boxed("root", &json!([]))]))),
        Ok(())
    );
    assert_eq!(validator.check(&update(&json!([text("c0", "x")]))), Ok(()));
    for message in [
        update(&json!([text("b", "x")])),
        update(&json!([boxed("root", &json!(["b"]))])),
    ] {
        assert_eq!(
            seen(validator.check(&message)),
            ["INTEGRITY_ERROR /components -"]
        );
    }
}

#[test]
fn a_surface_draws_10_000_nodes_and_no_more() {
    // The root, and a box with one text in each of 4,999 rows.
    let components = json!([
        boxed("root", &json!({ "componentId": "row", "path": "/rows" })),
        boxed("row", &json!(["cell"])),
        text("cell", "x"),
        text("extra", "x")
    ]);
    let mut validator = validator();
    let mut message = create("s", &components);
    message["createSurface"]["dataModel"] = json!({ "rows": vec![0; 4_999] });
    assert_eq!(validator.check(&message), Ok(()));
    assert_eq!(
        seen(validator.check(&write("/rows/4999", &json!(0)))),
        ["RECURSION_LIMIT_EXCEEDED /value row"]
    );
    let wider = update(&json!([boxed("row", &json!(["cell", "extra"]))]));
    assert_eq!(seen(validator.check(&wider)).len(), 1);
    // Another list may be as long as it likes.
    assert_eq!(
        validator.check(&write("/other", &json!(vec![0; 9_000]))),
        Ok(())
    );
    assert_eq!(validator.check(&write("/rows", &json!([1]))), Ok(()));
    assert_eq!(validator.check(&wider), Ok(()));
}

#[test]
fn the_long_path_of_a_list_is_not_read_for_every_row() {
    // Read for each of the 4,000 rows, these paths are 4 GB of text.
    for path in ["x/".repeat(500_000), "/x".repeat(500_000)] {
        let inner = json!({ "componentId": "cell", "path": path });
        let components = json!([
            boxed("root", &json!({ "componentId": "row", "path": "/rows" })),
            boxed("row", &inner),
            text("cell", "x")
        ]);
        let mut message = create("s", &components);
        // Three nodes a row could be too many, so each list is looked at. They have no rows, and count as one.
        message["createSurface"]["dataModel"] = json!({ "rows": vec![0; 4_000] });
        let started = Instant::now();
        assert_eq!(validator().check(&message), Ok(()));
        let took = started.elapsed();
        assert!(took < Duration::from_secs(10), "{took:?}");
    }
}

#[test]
fn a_list_that_is_written_far_out_costs_no_memory() {
    // Each message asks for 25 lists of 10,001 places. Kept as they are, 4,000 of these are a billion values.
    let mut validator = surface();
    let started = Instant::now();
    for index in 0..4_000 {
        let path = format!("/m{index}{}", "/10000".repeat(25));
        assert_eq!(validator.check(&write(&path, &json!(1))), Ok(()));
        // Looked at here, so that a broken build stops before the memory is gone.
        let took = started.elapsed();
        assert!(
            took < Duration::from_secs(5),
            "{index} writes took {took:?}"
        );
    }
    println!("4,000 writes far out took {:?}", started.elapsed());
    let mut one = surface();
    assert_eq!(one.check(&write("/rows/4", &json!(5))), Ok(()));
    let data = one.surface("s").expect("the surface").data();
    assert_eq!(data["rows"], json!([1, 2, null, null, 5]));
}

#[test]
fn what_a_newer_peer_adds_passes_only_where_it_may() {
    let mut newer = create("s", &json!([text("root", "x")]));
    newer["createSurface"]["later"] = json!(1);
    let unknown = json!({ "version": "1.0", "repaint": { "surfaceId": "s" } });
    let mut forma = Validator::new(vec![catalog()], ValidationConfig::forma());
    assert_eq!(forma.check(&newer), Ok(()));
    assert!(forma.surface("s").is_some());
    assert_eq!(forma.check(&unknown), Ok(()));
    let mut ours = validator();
    assert_eq!(seen(ours.check(&newer)), ["VALIDATION_FAILED /later -"]);
    assert_eq!(seen(ours.check(&unknown)), ["VALIDATION_FAILED  -"]);
    assert_eq!(
        seen(forma.check(&json!({ "version": "1.0" }))),
        ["VALIDATION_FAILED  -"]
    );

    // However much passes, it hides nothing: neither a mistake before it nor one after it.
    for count in [99, 101, 20_000] {
        let mut message = create("t", &json!([text("root", "x")]));
        for index in 0..count {
            message["createSurface"][format!("k{index}")] = json!(1);
        }
        let (mut before, mut after) = (message.clone(), message);
        before["createSurface"]["components"][0]["id"] = json!(5);
        after["createSurface"]["sendDataModel"] = json!(5);
        for message in [before, after] {
            let refused = forma.check(&message).is_err();
            assert!(refused, "{count} unknown properties");
        }
    }
}

#[test]
fn several_problems_make_one_report() {
    let problems = |components: Value| {
        let mut validator = surface();
        validator
            .check(&update(&components))
            .expect_err("a refusal")
    };
    let report = |components: Value| {
        let report = refusal_of(&problems(components)).expect("a report");
        (report.path, report.component_id)
    };
    let bad = json!({ "id": "a", "component": "Text", "color": "red", "size": 1 });
    assert_eq!(problems(json!([bad])).len(), 3);
    assert_eq!(
        report(json!([bad])),
        ("/components/0".to_owned(), Some("a".to_owned()))
    );
    let inner = json!({ "id": "a", "component": "Text", "text": { "@path": "/a", "x": { "@if": 1 }, "y": 1 } });
    assert_eq!(report(json!([inner])).0, "/components/0/text");
    // A problem of another component is another problem, also of the eleventh when the first is the second.
    let mut many: Vec<Value> = (0..11)
        .map(|index| text(&format!("c{index}"), "x"))
        .collect();
    many[1] = json!({ "id": "c1", "component": "Text" });
    many[10] = json!({ "id": "c10", "component": "Nope" });
    assert_eq!(report(json!(many)).0, "/components/1/text");
    assert_eq!(refusal_of(&[]), None);
}

#[test]
fn a_version_in_the_body_hides_no_other_problem() {
    let mut message = update(&json!([
        { "id": "a", "component": "Nope" },
        { "id": "b", "component": "Text" }
    ]));
    message["updateComponents"]["version"] = json!("1.0");
    let all = [
        "VALIDATION_FAILED /version -",
        "VALIDATION_FAILED /components/0/component a",
        "VALIDATION_FAILED /components/1/text b",
    ];
    assert_eq!(seen(surface().check(&message)), all);

    // Of a message in another version nothing else can be said, and its own version is what is wrong.
    message["version"] = json!("2.0");
    let own = surface().check(&message).expect_err("another version");
    message["updateComponents"] = json!({ "surfaceId": "s", "components": [] });
    assert_eq!(surface().check(&message), Err(own.clone()));
    assert_eq!(seen(Err(own)), all[..1]);
}

/// A root with this many columns of the Basic Catalog, each with this many texts.
fn page(columns: usize, texts: usize) -> Validator {
    let path = Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("../../spec/vendor/a2ui/upstream/catalogs/basic/v1/catalog.json");
    let document = fs::read_to_string(path).expect("the vendored catalog");
    let mut document: Value = serde_json::from_str(&document).expect("JSON");
    document["catalogId"] = json!("own");
    let column = |id: &str, children: &[String]| json!({ "id": id, "component": "Column", "children": children });
    let names: Vec<String> = (0..columns).map(|index| format!("g{index}")).collect();
    let mut components = vec![column("root", &names)];
    for name in &names {
        let children: Vec<String> = (0..texts).map(|index| format!("{name}_{index}")).collect();
        components.push(column(name, &children));
        components.extend(children.iter().map(|id| text(id, "x")));
    }
    let mut validator = Validator::new(vec![load(&document)], ValidationConfig::outgoing());
    assert_eq!(validator.check(&create("s", &json!(components))), Ok(()));
    assert_eq!(validator.complete("s"), Ok(()));
    validator
}

/// The fastest of many runs is the one that other work on the machine disturbed least.
fn fastest(validator: &mut Validator, messages: &[Value; 2]) -> Duration {
    let runs = (0..400).map(|run| {
        let started = Instant::now();
        assert_eq!(validator.check(&messages[run % 2]), Ok(()));
        started.elapsed()
    });
    runs.min().unwrap_or_default()
}

#[test]
fn a_change_costs_the_same_on_a_surface_of_100_components_and_of_9_901() {
    let nested = json!({ "id": "g3_3", "component": "Column", "children": ["g3_4"] });
    let changes = [
        (
            "a text",
            [
                update(&json!([text("g3_3", "one")])),
                update(&json!([text("g3_3", "two")])),
            ],
        ),
        (
            "a place in the tree",
            [
                update(&json!([nested])),
                update(&json!([text("g3_3", "two")])),
            ],
        ),
        (
            "a value of the data",
            [
                write("/rows/3", &json!(1)),
                write("/rows/3", &json!({ "a": 2 })),
            ],
        ),
    ];
    let (mut small, mut large) = (page(9, 10), page(100, 98));
    assert_eq!(
        large.surface("s").map(|it| it.component_ids().count()),
        Some(9_901)
    );
    for (name, messages) in changes {
        // A busy machine may spoil one round, but not all of them.
        let rounds = (0..5).map(|_| {
            (
                fastest(&mut small, &messages),
                fastest(&mut large, &messages),
            )
        });
        let (small, large) = rounds
            .min_by_key(|(small, large)| large.saturating_sub(*small))
            .expect("rounds");
        println!("{name}: {small:?} on 100 components, {large:?} on 9,901");
        assert!(
            large < small * 4 + Duration::from_micros(5),
            "{name}: {small:?}, {large:?}"
        );
    }
}
