//! How long the dearest drawings take that a [`Budget`] lets through, and those that it stops: the numbers of
//! `docs/design/agent-ui/SSR.md`, section 3. Every one is made of a message that a page takes.
//!
//! `cargo run --release -p forma-a2ui --features eval --example dearest_drawing`

#![allow(clippy::print_stdout)] // it reports to whoever runs it

use std::sync::Arc;
use std::time::{Duration, Instant};

use forma_a2ui::eval::{evaluate_checks, fit, resolve_dynamic, Budget, Evaluation, Field, Kind};
use forma_a2ui::{Catalog, Scope};
use serde_json::{json, Value};

/// How often a template may draw one component: a page has 10,000 nodes, and one of them is the list.
const ROWS: usize = 9_999;

/// The catalog of an application, with a function that takes any number of arguments.
const OPEN: &str = "https://example.com/catalogs/open/v1/catalog.json";

/// One component that a template repeats.
struct Shape {
    name: &'static str,
    data: Value,
    /// Each setting is resolved for each row.
    settings: Vec<Value>,
    checks: Value,
    kind: Kind,
}

fn call(name: &str, args: Value) -> Value {
    json!({ "@call": name, "args": args })
}

/// Draws rows until all are done or the budget is spent: how many, how long it took, and whether it was spent.
fn draw(shape: &Shape, rows: usize, catalogs: &[Arc<Catalog>]) -> (usize, Duration, bool) {
    let field = Field {
        name: "setting".to_owned(),
        kind: match &shape.kind {
            Kind::Boolean => Kind::Boolean,
            Kind::List(_) => Kind::List(Box::new(Kind::Number)),
            _ => Kind::Text,
        },
        default: None,
    };
    let budget = Budget::new();
    let start = Instant::now();
    let mut drawn = 0;
    for index in 0..rows {
        let path = format!("/rows/{index}");
        let evaluation = Evaluation {
            data: &shape.data,
            catalogs: Scope::new(catalogs, catalogs.first().map(|catalog| catalog.id())),
            path: &path,
            index: Some(index),
            budget: &budget,
        };
        for setting in &shape.settings {
            std::hint::black_box(fit(&resolve_dynamic(setting, &evaluation), &field, &budget));
        }
        std::hint::black_box(evaluate_checks(&shape.checks, &evaluation));
        if budget.is_spent() {
            return (drawn, start.elapsed(), true);
        }
        drawn += 1;
    }
    (drawn, start.elapsed(), false)
}

fn shapes() -> Vec<Shape> {
    let text = |name, data, setting| Shape {
        name,
        data,
        settings: vec![setting],
        checks: Value::Null,
        kind: Kind::Text,
    };
    let format = |template: &str| call("formatString", json!({ "value": template }));
    let regex = |pattern: &str| {
        call(
            "regex",
            json!({ "value": { "@path": "/v" }, "pattern": pattern }),
        )
    };
    let judged = |name, data, rules: Vec<Value>| Shape {
        name,
        data,
        settings: Vec::new(),
        checks: rules
            .into_iter()
            .map(|condition| json!({ "condition": condition, "message": "m" }))
            .collect(),
        kind: Kind::Text,
    };
    let wide: String = (0..40)
        .map(|index| {
            format!(
                "[{}-\u{ffff}]",
                char::from_u32(0x100 + index).unwrap_or('x')
            )
        })
        .collect::<Vec<_>>()
        .join("|");
    let arguments: serde_json::Map<_, _> = (0..94_000)
        .map(|index| (format!("a{index}"), json!(1)))
        .collect();
    let deep = (0..21).fold(json!(1), |offset, _| {
        call("@index", json!({ "offset": offset }))
    });
    let many = json!({ "@call": "join", "catalogId": OPEN, "args": arguments });
    vec![
        Shape {
            name: "ten plain bindings a row",
            data: json!({ "t": "a short text" }),
            settings: vec![json!({ "@path": "/t" }); 10],
            checks: Value::Null,
            kind: Kind::Text,
        },
        text(
            "one text of 1,000,000 characters",
            json!({ "v": "x".repeat(1_000_000) }),
            json!({ "@path": "/v" }),
        ),
        text(
            "the text of an object of 100,000 numbers",
            json!({ "v": vec![0.1; 100_000] }),
            json!({ "@path": "/v" }),
        ),
        text(
            "an e-mail check of 1,000,000 characters",
            json!({ "v": "x".repeat(1_000_000) }),
            call("email", json!({ "value": { "@path": "/v" } })),
        ),
        text(
            "a template of 10,000 characters that fails at its end",
            json!({}),
            format(&format!("{}${{", "x".repeat(9_998))),
        ),
        text(
            "a template of 1,000 paths",
            json!({ "a": 1 }),
            format(&"${/a}".repeat(1_000)),
        ),
        text(
            "a template of 3,000 arguments",
            json!({}),
            format(&{
                let arguments: String = (0..1_200).map(|index| format!("a{index}:1,")).collect();
                format!("${{not(value:true,{arguments})}}")
            }),
        ),
        text(
            "a template that writes 100,000 characters too many",
            json!({ "v": "é".repeat(100_001) }),
            format("${/v}"),
        ),
        judged(
            "a hundred texts of 100,000 characters that nobody sees",
            json!({ "v": "x".repeat(100_000) }),
            vec![call("not", json!({ "value": format("${/v}") })); 100],
        ),
        Shape {
            name: "a hundred settings, each by a path of 1,000 characters",
            data: json!({}),
            settings: vec![json!({ "@path": "/abcdefghijklmnopqrs".repeat(50) }); 100],
            checks: Value::Null,
            kind: Kind::Text,
        },
        judged(
            "a broad pattern on 4,096 characters",
            json!({ "v": "a".repeat(4_096) }),
            vec![regex(&wide)],
        ),
        judged(
            "the most moves of a pattern",
            json!({ "v": "a b".repeat(1_365) }),
            vec![regex(&format!(
                "^{}\\b{}",
                "(?:".repeat(8),
                "){1,2}".repeat(8)
            ))],
        ),
        judged(
            "a repeat of one character with a bound on 4,096",
            json!({ "v": "a".repeat(4_096) }),
            vec![regex("a{65536}")],
        ),
        judged(
            "up to 4,094 of any character on 4,096",
            json!({ "v": "a".repeat(4_096) }),
            vec![regex("^.{0,4094}")],
        ),
        judged(
            "up to 1,000 of any character on 1,000",
            json!({ "v": "a".repeat(1_000) }),
            vec![regex("^.{0,1000}")],
        ),
        judged(
            "a repeat of a choice on 4,096 characters",
            json!({ "v": "a".repeat(4_096) }),
            vec![regex("(?:a{1}|b){4096}")],
        ),
        judged(
            "a hundred patterns that are read anew",
            json!({ "v": "a" }),
            (0..101)
                .map(|index| regex(&format!("^(?:a|b{index}){{2}}[a-z]+x{{1,60}}$")))
                .collect(),
        ),
        judged(
            "a thousand rules a row",
            json!({ "v": 1 }),
            vec![json!({ "@path": "/v" }); 1_000],
        ),
        judged(
            "and of a thousand calls",
            json!({ "v": 1 }),
            vec![call(
                "and",
                json!({ "values": vec![call("not", json!({ "value": { "@path": "/v" } })); 1_000] }),
            )],
        ),
        text("a late call with 94,000 arguments", json!({}), many.clone()),
        text(
            "a call that fails before one with 94,000 arguments",
            json!({}),
            call("and", json!({ "values": [format("${"), many] })),
        ),
        text(
            "a call that fails before 1,155 @index, each 21 deep",
            json!({}),
            call("and", {
                let mut values = vec![deep; 1_156];
                values[0] = format("${");
                json!({ "values": values })
            }),
        ),
        text(
            "a template of 31 @index, each 20 deep",
            json!({}),
            format(
                &format!(
                    "${{not(value:{}1{})}}",
                    "@index(offset:".repeat(20),
                    ")".repeat(20)
                )
                .repeat(31),
            ),
        ),
        text(
            "a thousand calls in one and, then a list of 180,000 booleans",
            json!({}),
            call("and", {
                let mut values = vec![call("not", json!({ "value": true })); 1_000];
                values.push(call("and", json!({ "values": vec![true; 180_000] })));
                json!({ "values": values })
            }),
        ),
        Shape {
            name: "a list of 40,000 numbers a row",
            data: json!({ "v": vec![1; 40_000] }),
            settings: vec![json!({ "@path": "/v" })],
            checks: Value::Null,
            kind: Kind::List(Box::new(Kind::Number)),
        },
        Shape {
            name: "a literal list of 40,000 numbers a row",
            data: json!({}),
            settings: vec![json!(vec![1; 40_000])],
            checks: Value::Null,
            kind: Kind::Boolean,
        },
    ]
}

fn main() {
    let document = include_str!(concat!(
        env!("CARGO_MANIFEST_DIR"),
        "/../../spec/vendor/a2ui/upstream/catalogs/basic/v1/catalog.json"
    ));
    let document: Value = serde_json::from_str(document).expect("the Basic Catalog is JSON");
    let open = json!({ "protocolVersion": "1.0", "catalogId": OPEN, "components": {}, "functions": { "join": {
        "type": "object", "returnType": "boolean", "required": ["@call", "args"], "properties": {
            "@call": { "const": "join" },
            "args": { "type": "object", "additionalProperties": { "type": "number" } },
        },
    } } });
    let catalogs = [&document, &open]
        .map(|document| Arc::new(Catalog::from_json(document).expect("a catalog")));
    println!("| Each of up to {ROWS} rows has | Rows that pass | ms for those | ms until the one after is refused |");
    println!("|---|---|---|---|");
    for shape in shapes() {
        let fastest = |rows: usize| {
            let runs = (0..5).map(|_| draw(&shape, rows, &catalogs));
            runs.min_by_key(|(_, time, _)| *time).expect("five runs")
        };
        let (passing, until, spent) = fastest(ROWS);
        let (_, passes, _) = fastest(passing);
        let refused = if spent {
            format!("{:.1}", until.as_secs_f64() * 1e3)
        } else {
            "none is".to_owned()
        };
        println!(
            "| {} | {passing} | {:.1} | {refused} |",
            shape.name,
            passes.as_secs_f64() * 1e3
        );
    }
}
