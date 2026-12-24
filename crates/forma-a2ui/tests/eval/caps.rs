//! What one binding and one drawing may ask for (docs/design/agent-ui/SSR.md, section 3). Each number is tried at it
//! and one past it.

use forma_a2ui::eval::{
    evaluate_checks, fit, resolve_dynamic, try_resolve_dynamic, Budget, Evaluation, Field, Kind,
    Unresolved,
};
use forma_a2ui::Scope;
use serde_json::{json, Value};

use crate::{basic, BASIC};

/// Resolves values as one drawing does, over this data.
struct Drawing {
    data: Value,
    catalogs: [std::sync::Arc<forma_a2ui::Catalog>; 1],
    budget: Budget,
}

impl Drawing {
    fn new(data: Value) -> Self {
        Self {
            data,
            catalogs: [basic()],
            budget: Budget::new(),
        }
    }

    fn evaluation(&self) -> Evaluation<'_> {
        Evaluation {
            data: &self.data,
            catalogs: Scope::new(&self.catalogs, Some(BASIC)),
            path: "/",
            index: None,
            budget: &self.budget,
        }
    }

    fn draw(&self, value: &Value) -> Value {
        let evaluation = self.evaluation();
        resolve_dynamic(value, &evaluation).to_json()
    }
}

fn format(template: &str) -> Value {
    json!({ "@call": "formatString", "args": { "value": template } })
}

fn length_of(path: &str) -> Value {
    json!({ "@call": "length", "args": { "value": { "@path": path }, "min": 1 } })
}

#[test]
fn each_cap_of_one_binding_gives_null_past_it_and_the_value_at_it() {
    let not = |value: Value| json!({ "@call": "not", "args": { "value": value } });
    let calls = |count: usize| {
        let values = vec![not(json!(false)); count];
        json!({ "@call": "and", "args": { "values": values } })
    };
    let nested = |levels: usize| (0..levels).fold(json!(true), |value, _| not(value));
    let written = |more: &str| format(&format!("${{/half}}${{/half}}{more}"));
    let rows: [(&str, Value, Value, Value); 7] = [
        ("calls", calls(1_000), json!(true), calls(1_001)),
        ("levels of calls", nested(101), json!(false), nested(102)),
        (
            "characters of a template",
            format(&"x".repeat(10_000)),
            json!("x".repeat(10_000)),
            format(&"x".repeat(10_001)),
        ),
        (
            "characters that count two",
            format(&"😀".repeat(5_000)),
            json!("😀".repeat(5_000)),
            format(&"😀".repeat(5_001)),
        ),
        (
            "parts",
            format(&"${/n}".repeat(1_000)),
            json!("1".repeat(1_000)),
            format(&"${/n}".repeat(1_001)),
        ),
        (
            "characters written",
            written(""),
            json!("é".repeat(100_000)),
            written("x"),
        ),
        (
            "work on patterns",
            json!({ "@call": "regex", "args": { "value": { "@path": "/long" }, "pattern": "^x{4096}$" } }),
            json!({ "valid": true }),
            json!({ "@call": "regex", "args": { "value": { "@path": "/words" },
                "pattern": format!("^{}\\b{}", "(?:".repeat(16), "){1,2}".repeat(16)) } }),
        ),
    ];
    for (cap, at, expected, past) in rows {
        let drawing = Drawing::new(json!({
            "n": 1, "half": "é".repeat(50_000), "long": "x".repeat(4_096), "words": "a b".repeat(1_365),
        }));
        assert!(drawing.draw(&at) == expected, "{cap}: at it");
        assert_eq!(drawing.draw(&past), Value::Null, "{cap}: past it");
        let evaluation = drawing.evaluation();
        let failure = try_resolve_dynamic(&past, &evaluation).expect_err(cap);
        let Unresolved::Failed(failure) = failure else {
            panic!("{cap}: {failure:?}");
        };
        assert_eq!(json!(failure.code), "RECURSION_LIMIT_EXCEEDED", "{cap}");
        // It was this binding's own cap, so the next one still has a value.
        assert_eq!(drawing.draw(&json!({ "@path": "/n" })), json!(1), "{cap}");
        assert!(!drawing.budget.is_spent(), "{cap}");
    }
}

#[test]
fn bindings_and_check_rules_of_one_drawing_share_ten_million_characters() {
    let large = json!({ "large": "x".repeat(1_000_000) });
    let rules = |count: usize| {
        let rule = json!({ "condition": length_of("/large"), "message": "m" });
        Value::from(vec![rule; count])
    };
    let drawing = Drawing::new(large.clone());
    for _ in 0..5 {
        assert_eq!(drawing.draw(&length_of("/large")), json!({ "valid": true }));
    }
    let five = rules(5);
    let results = evaluate_checks(&five, &drawing.evaluation());
    assert!(results.is_valid && !drawing.budget.is_spent());
    // Nothing is left, and one more asks for more than that.
    assert_eq!(drawing.draw(&length_of("/large")), Value::Null);
    assert!(drawing.budget.is_spent());

    let drawing = Drawing::new(large);
    let _ = evaluate_checks(&rules(11), &drawing.evaluation());
    assert!(drawing.budget.is_spent());
}

#[test]
fn the_text_of_a_large_object_counts_each_time_it_is_made() {
    let large = json!({ "large": { "of": "x".repeat(1_000_000) } });
    let drawing = Drawing::new(large);
    let nine = Value::from(vec![length_of("/large"); 9]);
    assert_eq!(
        drawing.draw(&nine),
        Value::from(vec![json!({ "valid": true }); 9])
    );
    assert!(!drawing.budget.is_spent());
    drawing.draw(&length_of("/large"));
    assert!(drawing.budget.is_spent());
}

#[test]
fn texts_that_calls_make_in_a_list_stop_at_ten_million_characters() {
    let list = |count: usize| Value::from(vec![format("${/text}"); count]);
    let data = json!({ "text": "x".repeat(100_000) });
    let drawing = Drawing::new(data.clone());
    let texts = drawing.draw(&list(100));
    assert_eq!(texts.as_array().map(Vec::len), Some(100));
    assert!(texts[99] == data["text"] && !drawing.budget.is_spent());

    let drawing = Drawing::new(data);
    assert_eq!(drawing.draw(&list(101))[100], Value::Null);
    assert!(drawing.budget.is_spent());
}

#[test]
fn texts_that_are_handed_to_views_stop_at_ten_million_characters() {
    let data = json!({ "text": "x".repeat(1_000_000) });
    let drawing = Drawing::new(data);
    let field = Field {
        name: "text".to_owned(),
        kind: Kind::Text,
        default: None,
    };
    let binding = json!({ "@path": "/text" });
    let evaluation = drawing.evaluation();
    let value = resolve_dynamic(&binding, &evaluation);
    for _ in 0..10 {
        assert!(fit(&value, &field, &drawing.budget).is_some());
    }
    assert!(!drawing.budget.is_spent());
    assert_eq!(fit(&value, &field, &drawing.budget), None);
    assert!(drawing.budget.is_spent());
}

#[test]
fn a_drawing_looks_at_one_million_values_and_no_more() {
    // Nothing in it is text, so no other cap sees it.
    let numbers = Value::from(vec![0; 249_999]);
    let one = json!({ "@path": "/n" });
    let drawing = Drawing::new(json!({ "n": 1 }));
    for _ in 0..4 {
        assert_eq!(drawing.draw(&numbers), numbers);
        assert_eq!(drawing.draw(&one), json!(1));
    }
    assert!(!drawing.budget.is_spent());
    assert_eq!(drawing.draw(&one), Value::Null);
    assert!(drawing.budget.is_spent());

    // Rules that ask for nothing count too.
    let rules = Value::from(vec![json!({ "condition": { "@path": "/n" } }); 1_000]);
    let drawing = Drawing::new(json!({ "n": 1 }));
    let judged = (0..1_000).take_while(|_| {
        let _ = evaluate_checks(&rules, &drawing.evaluation());
        !drawing.budget.is_spent()
    });
    assert_eq!(judged.count(), 500);
}

/// They take a server time, and a page none. So only here do they count for more.
#[test]
fn a_long_path_and_a_long_text_of_a_template_count_as_more_values() {
    let drawing =
        Drawing::new(json!({ "text": "x".repeat(100_000), "large": "x".repeat(100_001) }));
    let mut before = 0.0;
    let mut costs = |value: &Value| {
        drawing.draw(value);
        let (_, values) = drawing.budget.used();
        values - std::mem::replace(&mut before, values)
    };
    let path = |length: usize| json!({ "@path": format!("/{}", "p".repeat(length - 1)) });
    assert_eq!(
        [costs(&path(127)), costs(&path(128)), costs(&path(1_024))],
        [1.0, 2.0, 9.0]
    );
    // The call, its argument, the one part and the binding in it.
    assert_eq!(costs(&format("${/text}")), 4.0 + 100.0);
    // One that is too long too, or many of them would take their time for nothing.
    assert_eq!(costs(&format("${/large}")), 4.0 + 100.0);
}

#[test]
fn the_lists_of_one_drawing_hold_ten_thousand_rows() {
    let rows = |count: usize| Value::from(vec![json!({ "id": 1 }); count]);
    let field = Field {
        name: "rows".to_owned(),
        kind: Kind::Rows {
            key: None,
            fields: Vec::new(),
        },
        default: None,
    };
    let drawing = Drawing::new(json!({ "most": rows(9_999), "one": rows(1) }));
    let (most, one) = (json!({ "@path": "/most" }), json!({ "@path": "/one" }));
    let evaluation = drawing.evaluation();
    let of = |value| {
        fit(
            &resolve_dynamic(value, &evaluation),
            &field,
            &drawing.budget,
        )
    };
    assert_eq!(
        of(&most).and_then(|rows| Some(rows.as_array()?.len())),
        Some(9_999)
    );
    assert_eq!(of(&one), Some(json!([{ "key": "0" }])));
    assert!(!drawing.budget.is_spent());
    assert_eq!(of(&one), None);
    assert!(drawing.budget.is_spent());
}

#[test]
fn nothing_is_computed_after_the_budget_is_spent() {
    let drawing = Drawing::new(json!({ "n": 1, "large": "x".repeat(10_000_001) }));
    assert_eq!(drawing.draw(&json!({ "@path": "/n" })), json!(1));
    assert_eq!(drawing.draw(&length_of("/large")), Value::Null);
    assert!(drawing.budget.is_spent());

    let one = json!({ "@path": "/n" });
    let evaluation = drawing.evaluation();
    assert_eq!(drawing.draw(&one), Value::Null);
    assert_eq!(drawing.draw(&json!([1, { "a": 1 }])), Value::Null);
    assert_eq!(
        try_resolve_dynamic(&one, &evaluation).expect_err("nothing"),
        Unresolved::Spent
    );
    let rules = json!([{ "condition": { "@path": "/gone" }, "message": "m" }]);
    assert!(evaluate_checks(&rules, &evaluation)
        .validation_results
        .is_empty());
}
