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
#[path = "conformance/gate.rs"]
mod gate;
#[path = "conformance/judge.rs"]
mod judge;
#[path = "conformance/little.rs"]
mod little;
#[path = "conformance/messages.rs"]
mod messages;
#[path = "conformance/run.rs"]
mod run;
#[path = "conformance/suites.rs"]
mod suites;
#[path = "conformance/surfaces.rs"]
mod surfaces;
#[path = "conformance/tolerance.rs"]
mod tolerance;

use std::collections::{BTreeMap, BTreeSet};
use std::io::Write;
use std::path::Path;

use gate::{count, line, problems, Facts};
use judge::{judge, Outcome, Outcomes, Pending};
use run::run;
use suites::{cases, json, profile, repository, Answer, Case, Suite};

/// Past the test harness, which holds back what `println!` writes.
/// Each entry is one line, whatever upstream named a case: the upstream report reads them.
fn print(lines: &[String]) {
    let mut out = std::io::stdout().lock();
    let lines = lines.iter().map(|line| line.replace(['\r', '\n'], " "));
    let text: String = lines.map(|line| format!("\n{line}")).collect();
    out.write_all(format!("{text}\n").as_bytes())
        .expect("a line");
}

fn pending() -> Pending {
    let list = Path::new(env!("CARGO_MANIFEST_DIR")).join("tests/conformance/pending.json");
    serde_json::from_value(json(&list)).expect("tickets, suites and case names")
}

/// What running some suites gave.
struct Ran {
    outcomes: Outcomes,
    /// `suite > case` to why it failed.
    failures: BTreeMap<String, String>,
    /// The cases that passed, and as `suite > case` those of them that check little.
    passed: Vec<Case>,
    little: BTreeSet<String>,
}

/// Runs every case that the profile gives the validator in these suites.
fn run_suites(profile: &BTreeMap<String, Suite>) -> Ran {
    let mut ran = Ran {
        outcomes: Outcomes::new(),
        failures: BTreeMap::new(),
        passed: Vec::new(),
        little: BTreeSet::new(),
    };
    for (path, suite) in profile {
        let did = ran.outcomes.entry(path.clone()).or_default();
        for case in cases(path, suite) {
            let outcome = match suite.answers.get(&case.name) {
                Some(Answer::LeftOut(_)) => continue,
                Some(Answer::Run(_)) => run(&case),
                None => Err("the profile has no answer for it".to_owned()),
            };
            let outcome = match outcome {
                Ok(()) => {
                    if little::checks_little(&case) {
                        ran.little.insert(format!("{path} > {}", case.name));
                    }
                    ran.passed.push(case.clone());
                    Outcome::Passed
                }
                Err(reason) => {
                    ran.failures
                        .insert(format!("{path} > {}", case.name), reason);
                    Outcome::Failed
                }
            };
            let twice = did.insert(case.name.clone(), outcome);
            assert!(twice.is_none(), "{path} has two cases named {}", case.name);
        }
    }
    ran
}

#[test]
fn every_case_gets_the_answer_of_the_profile() {
    let pending = pending();
    let profile = profile();
    let Ran {
        outcomes,
        failures,
        little,
        ..
    } = run_suites(&profile);
    println!("A2UI conformance, validator:");
    for (path, suite) in &profile {
        let [passed, failed, later, declined, _] = count([(path, suite)].into_iter(), &outcomes);
        println!("  {path}: {passed} passed, {failed} pending, {later} later, {declined} declined");
    }
    let gates: BTreeSet<&str> = profile.values().map(|suite| suite.gate.as_str()).collect();
    for gate in gates {
        let suites = profile.iter().filter(|(_, suite)| suite.gate == gate);
        let [passed, pending, later, declined, _] = count(suites, &outcomes);
        println!(
            "  gate {gate}: {} to run, {passed} of them passed and {pending} pending; {later} later, {declined} declined",
            passed + pending
        );
    }
    println!("  {} of the passes check little", little.len());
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

/// The suites of gate G2 on this side. FORMA-503's has a gate of its own.
fn g2() -> BTreeMap<String, Suite> {
    let mut profile = profile();
    profile.retain(|_, suite| suite.gate == "G2");
    profile
}

/// Runs the gate's suites and gathers what it looks at.
fn facts() -> (Facts, Ran) {
    let profile = g2();
    let ran = run_suites(&profile);
    let there = profile.iter().map(|(path, suite)| {
        let names = cases(path, suite).into_iter().map(|case| case.name);
        (path.clone(), names.collect())
    });
    let folder = Path::new(env!("CARGO_MANIFEST_DIR")).join("tests/conformance");
    let page = repository().join("docs/design/agent-ui/CONFORMANCE.md");
    let facts = Facts {
        there: there.collect(),
        outcomes: ran.outcomes.clone(),
        pending: pending(),
        files: gate::suite_files(),
        listed: gate::listed(),
        thin: ran.little.clone(),
        weak: serde_json::from_value(json(&folder.join("weak.json"))).expect("suites and names"),
        page: std::fs::read_to_string(page).expect("CONFORMANCE.md"),
        profile,
    };
    (facts, ran)
}

#[test]
fn g2_leaves_nothing_failed_unexplained_or_pending() {
    let (facts, ran) = facts();
    let problems = problems(&facts);
    let total = count(facts.profile.iter(), &facts.outcomes);
    let mut lines = vec![format!("G2 (FORMA-485) validator: {}", line(total))];
    for (path, suite) in &facts.profile {
        let own = count([(path, suite)].into_iter(), &facts.outcomes);
        lines.push(format!("  {path}: {}", line(own)));
    }
    lines.extend(
        ran.failures
            .iter()
            .map(|(name, why)| format!("  FAILED {name}: {why}")),
    );
    lines.extend(
        problems
            .iter()
            .map(|problem| format!("  STOPS THE GATE {problem}")),
    );
    lines.push(format!(
        "  {} of the passes check little: the case refuses nothing, and all it expects is that what was sent is there. weak.json names them:",
        facts.thin.len()
    ));
    for path in facts.profile.keys() {
        let prefix = format!("{path} > ");
        let own = facts
            .thin
            .iter()
            .filter(|name| name.starts_with(&prefix))
            .count();
        if own > 0 {
            lines.push(format!("    {path}: {own}"));
        }
    }
    print(&lines);
    assert_eq!(problems, [""; 0]);
}

#[test]
fn red_each_thing_the_gate_is_there_for_stops_it() {
    let (facts, _) = facts();
    let path = "conformance/core/data_deletion.yaml";
    let name = facts.there[path][0].clone();
    let place = format!("{path} > {name}");
    let after = |change: &dyn Fn(&mut Facts)| {
        let mut changed = facts.clone();
        change(&mut changed);
        problems(&changed)
    };
    let one = |change: &dyn Fn(&mut Facts), expected: &str| {
        let red = after(change);
        let found = red.iter().any(|problem| problem.contains(expected));
        assert!(found, "{expected}: {red:?}");
    };
    assert_eq!(after(&|_| {}), [""; 0]);
    one(
        &|facts| {
            let did = facts.outcomes.get_mut(path).expect("the suite");
            did.insert(name.clone(), Outcome::Failed);
        },
        &format!("{place}: failed"),
    );
    one(
        &|facts| {
            facts
                .outcomes
                .get_mut(path)
                .expect("the suite")
                .remove(&name);
        },
        &format!("{place}: did not run"),
    );
    let waiting = |suite: &str| {
        let names = BTreeMap::from([(suite.to_owned(), vec![name.clone()])]);
        Pending::from([("FORMA-555".to_owned(), names)])
    };
    one(
        &|facts| facts.pending = waiting(path),
        &format!("{place}: pending for FORMA-555"),
    );
    // The key of a later gate is its own.
    let later = waiting("conformance/agent/catalog_resolution.yaml");
    assert_eq!(after(&|facts| facts.pending = later.clone()), [""; 0]);

    let names = |change: &dyn Fn(&mut Vec<String>), expected: &str| {
        one(
            &|facts| change(facts.there.get_mut(path).expect("the suite")),
            expected,
        );
    };
    names(
        &|names| names.push("a_new_case".to_owned()),
        "a_new_case: upstream has it",
    );
    names(
        &|names| names.push(name.clone()),
        "two cases have this name",
    );
    names(
        &|names| names.retain(|each| *each != name),
        "the profile has it, and upstream's file does not",
    );
    one(
        &|facts| {
            facts
                .profile
                .get_mut(path)
                .expect("the suite")
                .answers
                .remove(&name);
        },
        "the profile has no such case",
    );
    one(
        &|facts| {
            facts
                .files
                .insert("conformance/core/a_new_suite.yaml".to_owned());
        },
        "a_new_suite.yaml: upstream has this suite",
    );
    one(
        &|facts| {
            facts.files.remove(path);
        },
        "upstream has no such file",
    );
    one(
        &|facts| {
            facts.thin.insert(place.clone());
        },
        &format!("{place}: passes and checks little"),
    );
    one(
        &|facts| {
            facts.thin.pop_first();
        },
        "weak.json lists it, and it is not",
    );
    one(
        &|facts| facts.page = facts.page.replace("| validator | ", "| validator | 1"),
        "counts: ",
    );
    one(&|facts| facts.page.clear(), "counts: ");
}

/// A case that nothing checks would still pass with another expectation.
#[test]
fn every_pass_that_counts_fails_when_what_its_case_expects_is_changed() {
    let profile = g2();
    let ran = run_suites(&profile);
    let counted = ran
        .passed
        .iter()
        .filter(|case| !little::checks_little(case));
    let mut unchanged = Vec::new();
    let mut held = 0;
    let mut survived = Vec::new();
    let mut unread = Vec::new();
    for case in counted {
        let changed = little::spoiled(case);
        if changed.fields == case.fields {
            unchanged.push(case.name.clone());
        } else {
            match run(&changed) {
                Ok(()) => survived.push(case.name.clone()),
                // It has to fail because something was compared, not because the harness cannot read the change.
                Err(reason) if reason.contains("knows no error category") => unread.push(reason),
                Err(_) => held += 1,
            }
        }
    }
    assert_eq!(survived, [""; 0]);
    assert_eq!(unread, [""; 0]);
    assert_eq!(unchanged, [""; 0]);
    assert!(held > 0);
}

#[test]
fn messages_decorated_with_what_a_newer_peer_adds_give_the_same_result() {
    let ran = run_suites(&g2());
    let mut lines = tolerance::surfaces(&ran.passed);
    let page = tolerance::from_a_page(&ran.passed);
    let declared = tolerance::declarations(&ran.passed);
    assert!(page > 0 && declared > 0);
    lines.insert(
        0,
        "G2: the messages of the suites, with what a newer peer adds".to_owned(),
    );
    lines.push(format!(
        "  {page} messages of a page, and {declared} declarations of what it draws"
    ));
    print(&lines);
}
