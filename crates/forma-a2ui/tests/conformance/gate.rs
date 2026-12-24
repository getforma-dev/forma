//! What stands in the way of gate G2, the validator's half. `packages/a2ui/tests/conformance/gate.test.ts` is
//! the engine's, and `docs/design/agent-ui/CONFORMANCE.md` says what each must print.

use std::collections::{BTreeMap, BTreeSet};
use std::fs;
use std::path::Path;

use crate::judge::{judge, Outcome, Outcomes, Pending};
use crate::suites::{json, repository, Answer, Suite};

/// Everything the gate looks at.
#[derive(Clone)]
pub(crate) struct Facts {
    /// The suites of G2 on the validator's side.
    pub(crate) profile: BTreeMap<String, Suite>,
    pub(crate) outcomes: Outcomes,
    pub(crate) pending: Pending,
    /// The suite files upstream ships, and those the profile lists.
    pub(crate) files: BTreeSet<String>,
    pub(crate) listed: BTreeSet<String>,
    /// The cases that the files of the suites hold.
    pub(crate) there: BTreeMap<String, Vec<String>>,
    /// The passes that check little, as `suite > case`, and the list that says which they may be.
    pub(crate) thin: BTreeSet<String>,
    pub(crate) weak: BTreeMap<String, Vec<String>>,
    /// CONFORMANCE.md
    pub(crate) page: String,
}

/// Passed, failed, later, declined and all.
pub(crate) type Count = [usize; 5];

pub(crate) fn count<'a>(
    suites: impl Iterator<Item = (&'a String, &'a Suite)>,
    did: &Outcomes,
) -> Count {
    let mut count = Count::default();
    for (path, suite) in suites {
        for (name, answer) in &suite.answers {
            let at = match answer {
                Answer::Run(_) => {
                    let outcome = did.get(path).and_then(|did| did.get(name));
                    usize::from(outcome != Some(&Outcome::Passed))
                }
                Answer::LeftOut(answer) => 2 + usize::from(answer != "later"),
            };
            count[at] += 1;
            count[4] += 1;
        }
    }
    count
}

pub(crate) fn line([passed, failed, later, declined, all]: Count) -> String {
    format!("{passed} passed, {failed} failed, {later} later, {declined} declined, {all} in all")
}

/// Every suite file upstream ships, whoever runs it, by its path in upstream's repository.
pub(crate) fn suite_files() -> BTreeSet<String> {
    let upstream = repository().join("spec/vendor/a2ui/upstream");
    let mut files = BTreeSet::new();
    let mut folders = vec![
        "conformance".to_owned(),
        "specification/v1_0/test/cases".to_owned(),
    ];
    while let Some(folder) = folders.pop() {
        for entry in fs::read_dir(upstream.join(&folder)).expect("a folder of upstream") {
            let entry = entry.expect("an entry");
            let path = format!("{folder}/{}", entry.file_name().to_string_lossy());
            let kind = Path::new(&path).extension().and_then(|it| it.to_str());
            if entry.path().is_dir() {
                if path != "conformance/test_data" {
                    folders.push(path);
                }
            } else if folder.starts_with("specification") && kind == Some("json")
                // What stands beside the folders of `conformance/` is about the suites.
                || folder.starts_with("conformance/") && kind == Some("yaml")
            {
                files.insert(path);
            }
        }
    }
    files
}

/// The suites of the standard that the profile lists.
pub(crate) fn listed() -> BTreeSet<String> {
    let profile = json(&repository().join("docs/design/agent-ui/profile.json"));
    let suites = profile["suites"].as_array().expect("suites").iter();
    let ours = suites.filter(|suite| suite["protocol"] == "a2ui");
    ours.map(|suite| suite["path"].as_str().expect("a path").to_owned())
        .collect()
}

/// The numbers of the validator's row of the design document: passed, later, declined and all.
fn wanted(page: &str) -> Vec<usize> {
    let row = page
        .lines()
        .find_map(|line| line.strip_prefix("| G2 (FORMA-485) | validator |"));
    let cells = row.unwrap_or_default().split('|');
    cells.filter_map(|cell| cell.trim().parse().ok()).collect()
}

pub(crate) fn problems(facts: &Facts) -> Vec<String> {
    let mut problems = Vec::new();
    for (ticket, suites) in &facts.pending {
        for (suite, names) in suites {
            if facts.profile.contains_key(suite) {
                problems.extend(
                    names
                        .iter()
                        .map(|name| format!("{suite} > {name}: pending for {ticket}")),
                );
            }
        }
    }
    let mut outcomes = facts.outcomes.clone();
    outcomes.retain(|path, _| facts.profile.contains_key(path));
    problems.extend(judge(&facts.profile, &outcomes, &Pending::new()));
    for file in facts.files.difference(&facts.listed) {
        problems.push(format!(
            "{file}: upstream has this suite, and the profile does not list it"
        ));
    }
    for file in facts.listed.difference(&facts.files) {
        problems.push(format!(
            "{file}: the profile lists this suite, and upstream has no such file"
        ));
    }
    for (path, suite) in &facts.profile {
        let names = facts.there.get(path).map(Vec::as_slice).unwrap_or_default();
        let mut seen = BTreeSet::new();
        for name in names {
            if !seen.insert(name) {
                problems.push(format!("{path} > {name}: two cases have this name"));
            }
            if !suite.answers.contains_key(name) {
                problems.push(format!(
                    "{path} > {name}: upstream has it, and the profile does not say what to do with it"
                ));
            }
        }
        for name in suite.answers.keys().filter(|name| !seen.contains(name)) {
            problems.push(format!(
                "{path} > {name}: the profile has it, and upstream's file does not"
            ));
        }
    }
    let weak = facts.weak.iter().flat_map(|(suite, names)| {
        let places = names.iter().map(move |name| format!("{suite} > {name}"));
        places
    });
    let weak: BTreeSet<String> = weak.collect();
    for name in facts.thin.difference(&weak) {
        problems.push(format!(
            "{name}: passes and checks little, and weak.json does not list it"
        ));
    }
    for name in weak.difference(&facts.thin) {
        problems.push(format!(
            "{name}: weak.json lists it, and it is not a pass that checks little"
        ));
    }
    let [passed, _, later, declined, all] = count(facts.profile.iter(), &facts.outcomes);
    let (got, wanted) = ([passed, later, declined, all], wanted(&facts.page));
    if got[..] != wanted[..] {
        problems.push(format!(
            "counts: {got:?} run and pass, later, declined and all, and CONFORMANCE.md says {wanted:?}"
        ));
    }
    problems
}
