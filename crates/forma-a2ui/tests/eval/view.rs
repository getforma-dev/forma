//! What a view is given on the server is what the page gives it: `spec/agent-ui/corpus/expressions/views.json`.

use forma_a2ui::eval::{derive, fit, resolve_dynamic, Budget, Evaluation, Field, Kind, Resolved};
use forma_a2ui::Scope;
use serde_json::{json, Map, Value};

use crate::{json_of, json_text};

fn fields(list: &Value) -> Vec<Field> {
    let list = list.as_array().expect("fields").iter();
    let field = |field: &Value| Field {
        name: field["name"].as_str().expect("a name").to_owned(),
        kind: kind(&field["type"]),
        default: field.get("default").cloned(),
    };
    list.map(field).collect()
}

fn kind(declared: &Value) -> Kind {
    match declared.as_str() {
        Some("text") => return Kind::Text,
        Some("number") => return Kind::Number,
        Some("integer") => return Kind::Integer,
        Some("boolean") => return Kind::Boolean,
        _ => {}
    }
    if let Some(choice) = declared["choice"].as_array() {
        Kind::Choice(choice.clone())
    } else if let Some(item) = declared.get("list") {
        Kind::List(Box::new(kind(item)))
    } else if let Some(object) = declared.get("object") {
        Kind::Object(fields(object))
    } else {
        Kind::Rows {
            key: declared["key"].as_str().map(str::to_owned),
            fields: fields(&declared["rows"]),
        }
    }
}

fn fitted(value: &Value, field: &Field) -> Option<Value> {
    fit(&Resolved::Json(value), field, &Budget::new())
}

#[test]
fn values_and_rules_give_a_view_what_the_page_gives_it() {
    let corpus = json_of("spec/agent-ui/corpus/expressions/views.json");
    let settings = fields(&corpus["settings"]);
    let cases = corpus["cases"].as_array().expect("cases");
    assert!(cases.len() >= 250);
    let mut wrong = Vec::new();
    let mut seen = json!({ "keyIn": 0, "when": 0, "inPage": 0 });
    for (index, case) in cases.iter().enumerate() {
        for rule in case["derive"].as_object().expect("rules").values() {
            for kind in rule
                .as_object()
                .expect("a rule")
                .keys()
                .filter(|key| *key != "cases")
            {
                seen[kind] = json!(seen[kind].as_u64().expect("a known rule") + 1);
            }
        }
        let (resolving, budget) = (Budget::new(), Budget::new());
        let evaluation = Evaluation {
            data: &case["values"],
            catalogs: Scope::new(&[], None),
            path: "/",
            index: None,
            budget: &resolving,
        };
        let mut props = Map::new();
        for setting in &settings {
            let bound = json!({ "@path": format!("/{}", setting.name) });
            let value = case["written"].get(&setting.name).unwrap_or(&bound);
            if let Some(value) = fit(&resolve_dynamic(value, &evaluation), setting, &budget) {
                props.insert(setting.name.clone(), value);
            }
        }
        let ((_, values), (characters, rows)) = (budget.used(), budget.handed());
        let cost = json!([characters, values as u64, rows]);
        if cost != case["cost"] {
            wrong.push(format!(
                "case {index}: a cost of {cost}, and {} in the page",
                case["cost"]
            ));
        }
        let notes =
            json!({ "keys": corpus["keys"], "state": corpus["state"], "derive": case["derive"] });
        derive(&notes, &mut props);
        for name in case["props"]
            .as_object()
            .expect("props")
            .keys()
            .chain(props.keys())
        {
            // As text, because 1 and 1.0 are one number. The order of names is not a view's business.
            let (here, page) = (props.get(name), case["props"].get(name));
            let text = |value: Option<&Value>| value.map(|value| json_text(&Resolved::Json(value)));
            if text(here) != text(page) {
                wrong.push(format!(
                    "case {index}, {name}: {here:?}, and {page:?} in the page"
                ));
            }
        }
    }
    let count = wrong.len();
    wrong.truncate(8);
    assert!(wrong.is_empty(), "{count} differ:\n{}", wrong.join("\n"));
    for (rule, count) in seen.as_object().expect("rules") {
        assert!(count.as_u64() > Some(50), "{rule}: {count}");
    }
}

#[test]
fn a_text_that_has_to_pass_is_absent_when_it_does_not() {
    let field = |default: Option<Value>| Field {
        name: "source".to_owned(),
        kind: Kind::TextThat(Box::new(|text| text.starts_with("https://media.example/"))),
        default,
    };
    let (good, bad) = (
        json!("https://media.example/a.png"),
        json!("https://other.example/a.png"),
    );
    assert_eq!(fitted(&good, &field(None)), Some(good.clone()));
    assert_eq!(fitted(&bad, &field(None)), None);
    assert_eq!(fitted(&bad, &field(Some(good.clone()))), Some(good));
}

/// JavaScript has one kind of number.
#[test]
fn a_choice_of_a_number_takes_it_however_it_is_written() {
    let field = Field {
        name: "columns".to_owned(),
        kind: Kind::Choice(vec![json!(1), json!(2)]),
        default: None,
    };
    assert_eq!(fitted(&json!(2.0), &field), Some(json!(2)));
    assert_eq!(fitted(&json!(3.0), &field), None);
}

#[test]
fn a_child_position_holds_no_value() {
    let tabs = Field {
        name: "tabs".to_owned(),
        kind: Kind::Rows {
            key: None,
            fields: vec![
                Field {
                    name: "title".to_owned(),
                    kind: Kind::Text,
                    default: None,
                },
                Field {
                    name: "child".to_owned(),
                    kind: Kind::Child,
                    default: None,
                },
            ],
        },
        default: None,
    };
    let value = json!([{ "title": "One", "child": "first" }]);
    assert_eq!(
        fitted(&value, &tabs),
        Some(json!([{ "key": "0", "title": "One" }]))
    );
}

/// The notes of the Basic Catalog, as the package has them.
#[test]
fn the_first_tab_is_open_and_only_that_one() {
    let notes = json_of("packages/a2ui/src/generated/basic-server.json");
    let mut props = Map::new();
    props.insert("tabs".to_owned(), json!([{ "key": "0" }, { "key": "1" }]));
    derive(&notes["Tabs"], &mut props);
    assert_eq!(props["open"], "0");
    let tab = |key: &str, chosen: bool| json!({ "key": key, "selected": chosen, "state": chosen.to_string(), "tabindex": if chosen { 0 } else { -1 }, "tab": "", "panel": "" });
    assert_eq!(props["tabs"], json!([tab("0", true), tab("1", false)]));
}

/// No generator writes such notes. They end all the same.
#[test]
fn rules_that_read_each_other_in_a_circle_are_absent() {
    let circle = |other: &str| json!({ "when": other, "cases": { "true": true, "false": false } });
    let notes = json!({ "keys": { "rows": "id" }, "derive": { "rows.a": circle("rows.b"), "rows.b": circle("rows.a") } });
    let mut props = Map::new();
    props.insert("rows".to_owned(), json!([{ "id": "1" }]));
    derive(&notes, &mut props);
    assert_eq!(props["rows"], json!([{ "id": "1" }]));
}
