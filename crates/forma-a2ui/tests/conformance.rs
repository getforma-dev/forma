//! Upstream's A2UI suites on the validator's side, with the answers of the profile
//! (`docs/design/agent-ui/CONFORMANCE.md`). Nothing here touches the network.

#![allow(clippy::print_stdout)] // the counts are this harness's report

#[path = "conformance/agreement.rs"]
mod agreement;
#[path = "conformance/answers.rs"]
mod answers;
#[path = "conformance/capabilities.rs"]
mod capabilities;
#[path = "conformance/catalogs.rs"]
mod catalogs;
#[path = "conformance/common_types.rs"]
mod common_types;
#[path = "conformance/judge.rs"]
mod judge;
#[path = "conformance/messages.rs"]
mod messages;
#[path = "conformance/run.rs"]
mod run;
#[path = "conformance/suites.rs"]
mod suites;
#[path = "conformance/surfaces.rs"]
mod surfaces;

use std::collections::BTreeMap;
use std::path::Path;

use judge::{judge, Outcome, Outcomes, Pending};
use run::{run, Pass};
use suites::{cases, json, profile, Answer};

/// The counts of one gate.
#[derive(Default)]
struct Count {
    passed: usize,
    pending: usize,
    later: usize,
    declined: usize,
}

#[test]
fn every_case_gets_the_answer_of_the_profile() {
    let list = Path::new(env!("CARGO_MANIFEST_DIR")).join("tests/conformance/pending.json");
    let pending: Pending =
        serde_json::from_value(json(&list)).expect("tickets, suites and case names");

    let profile = profile();
    let mut outcomes = Outcomes::new();
    let mut failures = BTreeMap::new();
    let mut little = 0;
    let mut gates: BTreeMap<&str, Count> = BTreeMap::new();
    println!("A2UI conformance, validator:");
    for (path, suite) in &profile {
        let did = outcomes.entry(path.clone()).or_default();
        let mut own = Count::default();
        for case in cases(path, suite) {
            let outcome = match suite.answers.get(&case.name) {
                Some(Answer::LeftOut(answer)) => {
                    *if answer == "later" {
                        &mut own.later
                    } else {
                        &mut own.declined
                    } += 1;
                    continue;
                }
                Some(Answer::Run(_)) => run(&case),
                None => Err("the profile has no answer for it".to_owned()),
            };
            let (outcome, count) = match outcome {
                Ok(pass) => {
                    little += usize::from(pass == Pass::Little);
                    (Outcome::Passed, &mut own.passed)
                }
                Err(reason) => {
                    failures.insert(format!("{path} > {}", case.name), reason);
                    (Outcome::Failed, &mut own.pending)
                }
            };
            *count += 1;
            let twice = did.insert(case.name.clone(), outcome);
            assert!(twice.is_none(), "{path} has two cases named {}", case.name);
        }
        println!(
            "  {path}: {} passed, {} pending, {} later, {} declined",
            own.passed, own.pending, own.later, own.declined
        );
        let gate = gates.entry(&suite.gate).or_default();
        gate.passed += own.passed;
        gate.pending += own.pending;
        gate.later += own.later;
        gate.declined += own.declined;
    }
    for (
        gate,
        Count {
            passed,
            pending,
            later,
            declined,
        },
    ) in &gates
    {
        println!(
            "  gate {gate}: {} to run, {passed} of them passed and {pending} pending; {later} later, {declined} declined",
            passed + pending
        );
    }
    println!(
        "  {little} of the passes check little: the case expects only that valid input is accepted"
    );
    for (ticket, suites) in &pending {
        println!(
            "  pending for {ticket}: {}",
            suites.values().map(Vec::len).sum::<usize>()
        );
    }

    let red: Vec<String> = judge(&profile, &outcomes, &pending)
        .into_iter()
        .map(|line| {
            let reason = failures
                .iter()
                .find(|(place, _)| line.starts_with(&format!("{place}: ")));
            reason.map_or(line.clone(), |(_, reason)| format!("{line}\n    {reason}"))
        })
        .collect();
    assert!(
        red.is_empty(),
        "{} lines are red:\n{}",
        red.len(),
        red.join("\n")
    );
}
