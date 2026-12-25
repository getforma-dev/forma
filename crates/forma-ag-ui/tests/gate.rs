//! Gate G1, the producer's half. `packages/ag-ui/tests/conformance/gate.test.ts`
//! is the reader's, and `docs/design/agent-ui/CONFORMANCE.md` says what each
//! must print. The gate has no pending list, so nothing unfinished can pass it.

#[allow(dead_code)] // the fixture tests use the rest
#[path = "support/documents.rs"]
mod documents;

use std::collections::{BTreeMap, BTreeSet};
use std::io::Write;
use std::path::{Path, PathBuf};

use documents::{documents, judge_invalid, judge_valid, name_of, read};
use serde_json::Value;

const SUITE: &str = "spec/1.0/fixtures";

fn repository() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR")).join("../..")
}

/// Case to answer (`run`, `later` or `declined`), for every case of the producer.
type Answers = BTreeMap<String, String>;
/// Case to why it failed, or `None`.
type Outcomes = BTreeMap<String, Option<String>>;

fn answers() -> Answers {
    let document = read(&repository().join("docs/design/agent-ui/conformance.json"));
    let suites = document["sides"]["producer"].as_object().expect("suites");
    assert_eq!(suites.keys().collect::<Vec<_>>(), [SUITE]);
    let groups = suites[SUITE]["groups"].as_array().expect("groups").iter();
    let cases = groups.flat_map(|group| {
        let answer = group["answer"].as_str().expect("an answer");
        let cases = group["cases"].as_array().expect("cases").iter();
        cases.map(move |case| (case.as_str().expect("a name").to_owned(), answer.to_owned()))
    });
    cases.collect()
}

/// Runs every document that is there.
fn outcomes() -> Outcomes {
    let valid = documents("valid").into_iter().map(|(definition, path)| {
        let failure = judge_valid(&definition, &path).err();
        (name_of(&path), failure)
    });
    let invalid = documents("invalid").into_iter().map(|(definition, path)| {
        let failure = judge_invalid(&definition, &path).err();
        (name_of(&path), failure)
    });
    valid.chain(invalid).collect()
}

/// What stands in the way of the gate.
fn problems(answers: &Answers, outcomes: &Outcomes, pending: &Value) -> Vec<String> {
    let mut problems = Vec::new();
    for (ticket, suites) in pending.as_object().expect("a pending list") {
        problems.push(format!("pending for {ticket}: {suites}"));
    }
    let names: BTreeSet<_> = answers.keys().chain(outcomes.keys()).collect();
    for name in names {
        let answer = answers.get(name).map(String::as_str);
        let problem = match (answer, outcomes.get(name)) {
            (Some("run"), Some(None)) | (Some("later" | "declined"), _) => continue,
            (Some("run"), Some(Some(why))) => format!("failed: {why}"),
            (Some("run"), None) => "did not run, and nothing says why".to_owned(),
            (_, _) => "upstream has it, and the profile does not say what to do with it".to_owned(),
        };
        problems.push(format!("{name}: {problem}"));
    }
    problems
}

/// Past the test harness, which holds back what `println!` writes.
/// Each entry is one line, whatever upstream named a case: the upstream report reads them.
fn print(lines: &[String]) {
    let mut out = std::io::stdout().lock();
    let lines = lines.iter().map(|line| line.replace(['\r', '\n'], " "));
    let text: String = lines.map(|line| format!("\n{line}")).collect();
    out.write_all(format!("{text}\n").as_bytes())
        .expect("a line");
}

#[test]
fn g1_0_failed_0_unexplained_nothing_pending() {
    let (answers, outcomes) = (answers(), outcomes());
    let pending =
        read(&Path::new(env!("CARGO_MANIFEST_DIR")).join("tests/conformance/pending.json"));
    let count = |answer: &str| answers.values().filter(|each| *each == answer).count();
    let runs = |name: &&String| answers.get(*name).is_some_and(|answer| answer == "run");
    let results = outcomes.iter().filter(|(name, _)| runs(name));
    let (passed, failed): (Vec<_>, Vec<_>) = results.partition(|(_, failure)| failure.is_none());
    let (later, declined) = (count("later"), count("declined"));
    let problems = problems(&answers, &outcomes, &pending);
    let mut lines = vec![format!(
        "G1 (FORMA-474) producer: {} passed, {} failed, {later} later, {declined} declined, {} in all",
        passed.len(), failed.len(), answers.len(),
    )];
    lines.extend(
        problems
            .iter()
            .map(|problem| format!("  STOPS THE GATE {problem}")),
    );
    print(&lines);
    assert_eq!(problems, [""; 0]);

    // The numbers of the design document, which are made from the profile.
    let page = std::fs::read_to_string(repository().join("docs/design/agent-ui/CONFORMANCE.md"));
    let page = page.expect("CONFORMANCE.md");
    let row = page
        .lines()
        .find_map(|line| line.strip_prefix("| G1 (FORMA-474) | producer |"));
    let wanted: Vec<usize> = row
        .expect("the row of the gate")
        .split('|')
        .filter_map(|cell| cell.trim().parse().ok())
        .collect();
    assert_eq!([passed.len(), later, declined, answers.len()], wanted[..]);
    assert!(passed.len() > 200);
}

#[test]
fn red_a_failed_a_skipped_a_pending_and_an_unknown_case_each_stop_the_gate() {
    let (answers, outcomes) = (answers(), outcomes());
    let none = serde_json::json!({});
    assert_eq!(problems(&answers, &outcomes, &none), [""; 0]);

    let name = "RunStartedEvent/valid/minimal";
    let mut failed = outcomes.clone();
    *failed.get_mut(name).expect("the case") = Some("planted".to_owned());
    assert_eq!(
        problems(&answers, &failed, &none),
        [format!("{name}: failed: planted")]
    );
    let mut skipped = outcomes.clone();
    skipped.remove(name);
    assert_eq!(
        problems(&answers, &skipped, &none),
        [format!("{name}: did not run, and nothing says why")]
    );
    let mut fewer = answers.clone();
    fewer.remove(name);
    assert_eq!(
        problems(&fewer, &outcomes, &none),
        [format!(
            "{name}: upstream has it, and the profile does not say what to do with it"
        )]
    );
    let pending = serde_json::json!({"FORMA-465": {SUITE: [name]}});
    assert_eq!(problems(&answers, &outcomes, &pending).len(), 1);
}
