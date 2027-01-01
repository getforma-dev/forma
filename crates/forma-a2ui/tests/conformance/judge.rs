//! Compares what the harness did with the profile and the pending list, by the rules of
//! CONFORMANCE.md, "Cases that are not built yet". `judgeRun` in `scripts/agent-ui-profile.mjs` is the
//! same for JavaScript.

use std::collections::{BTreeMap, BTreeSet};

use crate::suites::{Answer, Suite};

/// What a case that ran did.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum Outcome {
    Passed,
    Failed,
}

/// Suite, then case.
pub(crate) type Outcomes = BTreeMap<String, BTreeMap<String, Outcome>>;
/// Ticket, then suite, then the cases it will make pass.
pub(crate) type Pending = BTreeMap<String, BTreeMap<String, Vec<String>>>;

/// Everything that makes the run red. Empty when nothing failed and every gap is explained.
pub(crate) fn judge(
    profile: &BTreeMap<String, Suite>,
    outcomes: &Outcomes,
    pending: &Pending,
) -> Vec<String> {
    let mut red = Vec::new();
    let mut waiting: BTreeMap<(&str, &str), &str> = BTreeMap::new();
    for (ticket, suites) in pending {
        let number = ticket.strip_prefix("FORMA-").unwrap_or_default();
        if number.is_empty() || !number.bytes().all(|byte| byte.is_ascii_digit()) {
            red.push(format!(
                "the pending list names {ticket:?}, which is not a ticket"
            ));
        }
        for (suite, names) in suites {
            for name in names {
                if let Some(other) = waiting.insert((suite, name), ticket) {
                    red.push(format!(
                        "{suite} > {name}: pending twice, for {other} and {ticket}"
                    ));
                }
            }
        }
    }

    let mut unused: BTreeSet<(&str, &str)> = waiting.keys().copied().collect();
    let nothing = BTreeMap::new();
    for (path, suite) in profile {
        let did = outcomes.get(path).unwrap_or(&nothing);
        for (name, answer) in &suite.answers {
            let place = (path.as_str(), name.as_str());
            let outcome = did.get(name);
            if let Answer::LeftOut(answer) = answer {
                if outcome.is_some() {
                    red.push(format!(
                        "{path} > {name}: ran, but the profile says {answer}"
                    ));
                }
                continue;
            }
            unused.remove(&place);
            match (waiting.get(&place), outcome) {
                (Some(ticket), Some(Outcome::Passed)) => red.push(format!(
                    "{path} > {name}: passes, so take it off the pending list of {ticket}"
                )),
                (None, Some(Outcome::Failed)) => red.push(format!("{path} > {name}: failed")),
                (None, None) => red.push(format!(
                    "{path} > {name}: did not run, and neither the profile nor the pending list says why"
                )),
                _ => {}
            }
        }
    }
    for (path, did) in outcomes {
        let known = profile.get(path).map(|suite| &suite.answers);
        for name in did
            .keys()
            .filter(|name| !known.is_some_and(|known| known.contains_key(*name)))
        {
            red.push(format!("{path} > {name}: the profile has no such case"));
        }
    }
    for (path, name) in unused {
        red.push(format!(
            "{path} > {name}: pending, but the profile does not run it on this side"
        ));
    }
    red
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::suites::Rules;

    fn profile() -> BTreeMap<String, Suite> {
        let answers = [
            ("works", Answer::Run(Rules::Strict)),
            ("waits", Answer::Run(Rules::Strict)),
            ("left out", Answer::LeftOut("declined".to_owned())),
        ];
        let suite = Suite {
            gate: "G2".to_owned(),
            answers: answers
                .map(|(name, answer)| (name.to_owned(), answer))
                .into(),
        };
        BTreeMap::from([("suite".to_owned(), suite)])
    }

    fn outcomes(did: &[(&str, Outcome)]) -> Outcomes {
        let did = did
            .iter()
            .map(|(name, outcome)| ((*name).to_owned(), *outcome));
        BTreeMap::from([("suite".to_owned(), did.collect())])
    }

    fn pending(entries: &[(&str, &[&str])]) -> Pending {
        let entries = entries.iter().map(|(ticket, names)| {
            let names = names.iter().map(|name| (*name).to_owned()).collect();
            (
                (*ticket).to_owned(),
                BTreeMap::from([("suite".to_owned(), names)]),
            )
        });
        entries.collect()
    }

    const GOOD: [(&str, Outcome); 2] = [("works", Outcome::Passed), ("waits", Outcome::Failed)];

    #[test]
    fn a_run_that_matches_the_list_is_green() {
        let list = pending(&[("FORMA-1", &["waits"])]);
        assert_eq!(judge(&profile(), &outcomes(&GOOD), &list), [""; 0]);
        // A pending case may also not run at all.
        assert_eq!(judge(&profile(), &outcomes(&GOOD[..1]), &list), [""; 0]);
    }

    #[test]
    fn each_red_rule_turns_the_run_red() {
        let waits: &[(&str, &[&str])] = &[("FORMA-1", &["waits"])];
        let all = [("works", Outcome::Passed), ("waits", Outcome::Passed)];
        let ran_left_out = [GOOD[0], GOOD[1], ("left out", Outcome::Failed)];
        let unknown = [GOOD[0], GOOD[1], ("invented", Outcome::Passed)];
        type Row<'a> = (
            &'a [(&'a str, Outcome)],
            &'a [(&'a str, &'a [&'a str])],
            &'a str,
        );
        let rows: [Row<'_>; 9] = [
            (&all, waits, "suite > waits: passes, so take it off"),
            (&GOOD, &[], "suite > waits: failed"),
            (&GOOD[1..], waits, "suite > works: did not run"),
            (
                &GOOD,
                &[("FORMA-1", &["waits", "gone"])],
                "suite > gone: pending, but",
            ),
            (
                &GOOD,
                &[("FORMA-1", &["waits", "left out"])],
                "suite > left out: pending, but",
            ),
            (
                &GOOD,
                &[("FORMA-1", &["waits"]), ("FORMA-2", &["waits"])],
                "suite > waits: pending twice",
            ),
            (&GOOD, &[("soon", &["waits"])], "which is not a ticket"),
            (
                &ran_left_out,
                waits,
                "suite > left out: ran, but the profile says declined",
            ),
            (
                &unknown,
                waits,
                "suite > invented: the profile has no such case",
            ),
        ];
        for (did, list, expected) in rows {
            let red = judge(&profile(), &outcomes(did), &pending(list));
            assert_eq!(red.len(), 1, "{expected}: {red:?}");
            assert!(red[0].contains(expected), "{expected}: {red:?}");
        }
    }
}
