//! The checker on values a hostile or newer peer could send.

use forma_ag_ui::check::{
    check, check_at_most, Issue, JsonType, Kind, Node, Property, MAX_DEPTH, MAX_ISSUES,
};
use forma_ag_ui::schema::{EVENT, RUN_AGENT_INPUT, SCHEMA};
use serde_json::{json, Value};

fn event(value: &Value) -> Vec<(Kind, String)> {
    summary(check(SCHEMA, EVENT, value))
}

fn summary(issues: Vec<Issue>) -> Vec<(Kind, String)> {
    issues
        .into_iter()
        .map(|issue| (issue.kind, issue.path))
        .collect()
}

fn found(kind: Kind, path: &str) -> Vec<(Kind, String)> {
    vec![(kind, path.to_owned())]
}

#[test]
fn a_known_event_with_a_wrong_value_names_its_own_field() {
    let wrong = json!({"type": "TEXT_MESSAGE_CONTENT", "messageId": "m1", "delta": 5});
    let issues = check(SCHEMA, EVENT, &wrong);
    assert_eq!(issues.len(), 1);
    assert_eq!(
        (
            issues[0].kind,
            issues[0].path.as_str(),
            issues[0].expected.as_str()
        ),
        (Kind::Type, "/delta", "string")
    );

    let missing = json!({"type": "TEXT_MESSAGE_CONTENT", "messageId": "m1"});
    assert_eq!(event(&missing), found(Kind::Missing, "/delta"));
    let whole = json!({"type": "TEXT_MESSAGE_CONTENT", "messageId": "m1", "delta": "d"});
    assert_eq!(event(&whole), []);
}

#[test]
fn unknown_material_is_told_apart_from_a_malformed_value() {
    let newer_type = json!({"type": "SOMETHING_NEWER", "anything": 1});
    let issues = check(SCHEMA, EVENT, &newer_type);
    assert_eq!(summary(issues.clone()), found(Kind::Variant, "/type"));
    assert!(
        issues[0].expected.contains("\"RUN_STARTED\""),
        "{}",
        issues[0].expected
    );

    let newer_property = json!({"type": "RUN_ERROR", "message": "m", "somethingNewer": true});
    assert_eq!(
        event(&newer_property),
        found(Kind::Unknown, "/somethingNewer")
    );

    let newer_member = json!({"type": "RUN_FINISHED", "threadId": "t", "runId": "r", "outcome": {"type": "paused"}});
    assert_eq!(event(&newer_member), found(Kind::Variant, "/outcome/type"));

    let malformed = json!({"type": "RUN_ERROR", "message": 7});
    assert_eq!(event(&malformed), found(Kind::Type, "/message"));
    assert_eq!(event(&json!({"type": 7})), found(Kind::Type, "/type"));
    assert_eq!(event(&json!({})), found(Kind::Missing, "/type"));
    assert_eq!(event(&json!([])), found(Kind::Type, ""));
}

#[test]
fn what_the_schema_leaves_open_is_kept() {
    let patch = json!({
        "type": "STATE_DELTA",
        "delta": [{"op": "remove", "path": "/a", "value": "left over"}],
        "metadata": {"anything": null}
    });
    assert_eq!(event(&patch), []);
}

#[test]
fn every_fault_is_reported_in_one_pass() {
    let input = json!({
        "threadId": "t",
        "runId": "r",
        "newer": 1,
        "state": null,
        "messages": [
            {"id": "m", "role": "user", "content": [{"type": "image", "source": {"type": "url"}}]},
            {"id": "n", "role": "narrator"}
        ],
        "resume": [{"interruptId": "i", "status": "expired"}]
    });
    let mut issues = summary(check(SCHEMA, RUN_AGENT_INPUT, &input));
    issues.sort_by(|a, b| a.1.cmp(&b.1));
    assert_eq!(
        issues,
        [
            (
                Kind::Missing,
                "/messages/0/content/0/source/value".to_owned()
            ),
            (Kind::Variant, "/messages/1/role".to_owned()),
            (Kind::Unknown, "/newer".to_owned()),
            (Kind::Value, "/resume/0/status".to_owned()),
            (Kind::Type, "/state".to_owned()),
        ]
    );
}

#[test]
fn numbers_are_whole_and_in_range_as_json_schema_reads_them() {
    let at = |timestamp: Value| {
        event(&json!({"type": "RUN_ERROR", "message": "m", "timestamp": timestamp}))
    };
    assert_eq!(at(json!(9_007_199_254_740_991_i64)), []);
    assert_eq!(at(json!(-9_007_199_254_740_991_i64)), []);
    assert_eq!(
        at(json!(1.0)),
        [],
        "a float with no fraction is an integer in JSON Schema"
    );
    assert_eq!(
        at(json!(9_007_199_254_740_992_i64)),
        found(Kind::Maximum, "/timestamp")
    );
    assert_eq!(at(json!(u64::MAX)), found(Kind::Maximum, "/timestamp"));
    assert_eq!(
        at(json!(-9_007_199_254_740_992_i64)),
        found(Kind::Minimum, "/timestamp")
    );
    assert_eq!(at(json!(1.5)), found(Kind::Type, "/timestamp"));
    assert_eq!(at(json!("1")), found(Kind::Type, "/timestamp"));
}

#[test]
fn a_json_pointer_is_matched_as_the_schema_pattern_does() {
    let at = |path: &str| {
        event(&json!({"type": "STATE_DELTA", "delta": [{"op": "remove", "path": path}]}))
    };
    for good in ["", "/", "/a", "/a/b", "/a~0b/~1", "//", "/a b/\n"] {
        assert_eq!(at(good), [], "{good:?}");
    }
    for bad in ["a", "a/b", "/a~", "/a~2", "~0", "/~01~"] {
        assert_eq!(at(bad), found(Kind::Pattern, "/delta/0/path"), "{bad:?}");
    }
}

#[test]
fn a_path_is_a_json_pointer() {
    let value = json!({"type": "RUN_ERROR", "message": "m", "a/b~c": 1});
    assert_eq!(event(&value), found(Kind::Unknown, "/a~1b~0c"));
}

#[test]
fn reading_stops_at_the_depth_limit_and_says_where() {
    // A table that holds itself: an array of arrays.
    static NESTED: &[Node] = &[Node {
        kind: Some(JsonType::Array),
        items: Some(0),
        ..Node::ANY
    }];
    let tower = |height: usize| (0..height).fold(json!([]), |inner, _| json!([inner]));
    assert_eq!(check(NESTED, 0, &tower(MAX_DEPTH)), []);
    let issues = check(NESTED, 0, &tower(MAX_DEPTH + 1));
    assert_eq!(
        summary(issues),
        found(Kind::Depth, &"/0".repeat(MAX_DEPTH + 1))
    );
    assert_eq!(
        summary(check(NESTED, 0, &tower(100))),
        found(Kind::Depth, &"/0".repeat(MAX_DEPTH + 1))
    );
}

#[test]
fn a_place_outside_the_table_is_an_issue_and_does_not_panic() {
    static DANGLING: &[Node] = &[Node {
        properties: &[("a", Property::At(7))],
        closed: true,
        ..Node::ANY
    }];
    assert_eq!(
        summary(check(SCHEMA, usize::MAX, &json!({}))),
        found(Kind::NoNode, "")
    );
    assert_eq!(summary(check(&[], 0, &json!({}))), found(Kind::NoNode, ""));
    assert_eq!(
        summary(check(DANGLING, 0, &json!({"a": {"evil": 1}}))),
        found(Kind::NoNode, "/a")
    );
}

#[test]
fn every_place_the_table_names_is_in_it() {
    let mut named = 0;
    for node in SCHEMA {
        let properties = node.properties.iter().filter_map(|(_, child)| match child {
            Property::At(at) => Some(*at),
            Property::Is(_) => None,
        });
        let places = properties
            .chain(node.members.iter().map(|(_, at)| *at))
            .chain(node.by_type.iter().copied())
            .chain(
                [node.items, node.rest, node.otherwise]
                    .into_iter()
                    .flatten(),
            );
        for at in places {
            assert!(at < SCHEMA.len(), "{at}");
            named += 1;
        }
    }
    assert!(named > 300, "{named}");
}

#[test]
fn what_is_reported_is_bounded_and_the_cut_is_said() {
    let usage = |count: usize| {
        let usage = vec![json!(1); count];
        json!({"type": "RUN_FINISHED", "threadId": "t", "runId": "r", "usage": usage})
    };
    let whole = check(SCHEMA, EVENT, &usage(MAX_ISSUES));
    assert_eq!(whole.len(), MAX_ISSUES);
    assert!(whole.iter().all(|issue| issue.kind == Kind::Type));

    let cut = check(SCHEMA, EVENT, &usage(500_000));
    assert_eq!(cut.len(), MAX_ISSUES + 1);
    assert_eq!(cut.last().map(|issue| issue.kind), Some(Kind::Limit));

    assert_eq!(
        summary(check_at_most(SCHEMA, EVENT, &usage(3), 1)),
        [
            (Kind::Type, "/usage/0".to_owned()),
            (Kind::Limit, String::new())
        ]
    );
    assert_eq!(check_at_most(SCHEMA, EVENT, &usage(0), 0), []);
}
