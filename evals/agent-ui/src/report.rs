//! The counts of a recording, as the tables of the README.

use std::collections::BTreeMap;
use std::fmt::Write;

use super::replay::{word, Ran};

/// The 95 % range of a share, after Wilson, in whole percent.
pub fn range(hits: usize, of: usize) -> (f64, f64) {
    if of == 0 {
        return (0.0, 100.0);
    }
    #[allow(clippy::cast_precision_loss)] // the counts are a few hundred
    let (hits, of) = (hits as f64, of as f64);
    let z = 1.96_f64;
    let share = hits / of;
    let middle = share + z * z / (2.0 * of);
    let spread = z * (share * (1.0 - share) / of + z * z / (4.0 * of * of)).sqrt();
    let bound = |value: f64| (100.0 * value / (1.0 + z * z / of)).clamp(0.0, 100.0);
    (bound(middle - spread), bound(middle + spread))
}

#[allow(clippy::cast_precision_loss)]
fn percent(hits: usize, of: usize) -> f64 {
    if of == 0 {
        0.0
    } else {
        100.0 * hits as f64 / of as f64
    }
}

fn share(hits: usize, of: usize) -> String {
    let (low, high) = range(hits, of);
    format!("{hits} ({:.1} %, {low:.0} to {high:.0})", percent(hits, of))
}

fn median(mut values: Vec<f64>) -> f64 {
    values.sort_by(f64::total_cmp);
    let middle = values.len() / 2;
    match (values.get(middle), values.len() % 2) {
        (Some(upper), 0) => (values[middle - 1] + upper) / 2.0,
        (Some(only), _) => *only,
        (None, _) => 0.0,
    }
}

/// The mean, the median, and the value that nine in ten stay below.
pub fn spread(mut values: Vec<f64>) -> (f64, f64, f64) {
    values.sort_by(f64::total_cmp);
    #[allow(clippy::cast_precision_loss)]
    let mean = values.iter().sum::<f64>() / values.len().max(1) as f64;
    let slowest = values.get(values.len() * 9 / 10).or(values.last());
    (
        mean,
        median(values.clone()),
        slowest.copied().unwrap_or_default(),
    )
}

/// How long people waited for a valid screen, repairs included, for each model: the mean, the median and the
/// slowest tenth, in seconds. A run without a valid screen has no time, and is counted beside them.
pub fn waits(runs: &[(String, Option<f64>)]) -> String {
    let mut by: BTreeMap<&str, Vec<Option<f64>>> = BTreeMap::new();
    for (model, seconds) in runs {
        by.entry("All").or_default().push(*seconds);
        by.entry(model.trim_start_matches("claude-"))
            .or_default()
            .push(*seconds);
    }
    let mut text = "| | Runs | With a valid screen | Mean | Median | Slowest tenth |\n|---|---|---|---|---|---|\n".to_owned();
    for (model, all) in by {
        let (mean, median, slowest) = spread(all.iter().flatten().copied().collect());
        let _ = writeln!(
            text,
            "| {model} | {} | {} | {mean:.1} | {median:.1} | {slowest:.1} |",
            all.len(),
            all.iter().flatten().count()
        );
    }
    text
}

fn count(runs: &[&Ran<'_>], holds: impl Fn(&Ran<'_>) -> bool) -> usize {
    runs.iter().filter(|ran| holds(ran)).count()
}

fn row(name: &str, runs: &[&Ran<'_>]) -> String {
    let first = |pick: fn(&(u64, u64, f64)) -> f64| {
        median(
            runs.iter()
                .filter_map(|ran| ran.cost.first().map(pick))
                .collect(),
        )
    };
    #[allow(clippy::cast_precision_loss)]
    let calls =
        runs.iter().map(|ran| ran.cost.len()).sum::<usize>() as f64 / runs.len().max(1) as f64;
    #[allow(clippy::cast_precision_loss)]
    let (tokens_in, tokens_out, seconds) = (
        first(|cost| cost.0 as f64),
        first(|cost| cost.1 as f64),
        first(|cost| cost.2),
    );
    format!(
        "| {name} | {} | {} | {} | {} | {tokens_in:.0} | {tokens_out:.0} | {seconds:.1} | {calls:.2} |\n",
        runs.len(),
        share(count(runs, |ran| ran.valid_at_once()), runs.len()),
        share(count(runs, |ran| ran.valid()), runs.len()),
        share(count(runs, |ran| ran.serves()), runs.len()),
    )
}

/// The tables. With `each`, also a row for every request and a line for every run that owes something.
pub fn tables(ran: &[Ran<'_>], each: bool) -> String {
    let mut text = String::new();
    let head = "| | Runs | Valid at once | Valid after the repairs | Everything owed is there | Tokens in | Tokens out | Seconds | Calls a run |\n|---|---|---|---|---|---|---|---|---|\n";
    let all: Vec<&Ran<'_>> = ran.iter().collect();
    let mut groups: Vec<(String, Vec<&Ran<'_>>)> = vec![("All".to_owned(), all.clone())];
    let mut add = |title: &str, key: &dyn Fn(&Ran<'_>) -> String| {
        let mut by: BTreeMap<String, Vec<&Ran<'_>>> = BTreeMap::new();
        for one in &all {
            by.entry(key(one)).or_default().push(one);
        }
        groups.extend(
            by.into_iter()
                .map(|(name, runs)| (format!("{title}: {name}"), runs)),
        );
    };
    add("Model", &|ran| {
        ran.model.trim_start_matches("claude-").to_owned()
    });
    add("Requests", &|ran| ran.request.kind.clone());
    add("Set", &|ran| {
        if ran.request.held {
            "held back"
        } else {
            "open"
        }
        .to_owned()
    });
    add("Asked with", &|ran| ran.how.clone());
    add("Kind", &|ran| {
        let request = ran.request;
        let new = request.shown.is_empty() && request.up.is_none();
        let placed = request.data.is_some() || !request.tables.is_empty();
        match (new, placed || !request.figures.is_empty()) {
            (true, false) => "a new screen",
            (true, true) => "a new screen, data placed",
            (false, false) => "a change",
            (false, true) => "a change, data placed",
        }
        .to_owned()
    });
    text.push_str(head);
    for (name, runs) in &groups {
        text.push_str(&row(name, runs));
    }

    let mut first: BTreeMap<String, usize> = BTreeMap::new();
    for one in ran.iter().filter(|ran| !ran.valid_at_once()) {
        let outcome = one
            .attempts
            .first()
            .map_or("no answer".to_owned(), |attempt| word(&attempt.outcome));
        *first.entry(outcome).or_default() += 1;
    }
    text.push_str("\n| A first answer that was not valid | Runs |\n|---|---|\n");
    for (outcome, runs) in &first {
        let _ = writeln!(text, "| {outcome} | {runs} |");
    }
    let waited: Vec<(String, Option<f64>)> = ran
        .iter()
        .map(|ran| (ran.model.clone(), ran.seconds_to_a_screen()))
        .collect();
    let _ = write!(
        text,
        "\nSeconds until a valid screen, repairs included:\n\n{}",
        waits(&waited)
    );
    let changed = ran.iter().filter(|ran| {
        ran.recorded
            != ran
                .attempts
                .iter()
                .map(|attempt| word(&attempt.outcome))
                .collect::<Vec<_>>()
    });
    let changed: Vec<&str> = changed.map(|ran| ran.name.as_str()).collect();
    let _ = writeln!(
        text,
        "\nJudged otherwise now than when it was recorded: {}",
        if changed.is_empty() {
            "none".to_owned()
        } else {
            changed.join(", ")
        }
    );

    if each {
        text.push_str("\n| Request | Valid at once | After the repairs | Everything owed |\n|---|---|---|---|\n");
        let mut by: BTreeMap<&str, Vec<&Ran<'_>>> = BTreeMap::new();
        for one in ran {
            by.entry(one.request.id.as_str()).or_default().push(one);
        }
        for (id, runs) in &by {
            let (at_once, valid, serves) = (
                count(runs, |ran| ran.valid_at_once()),
                count(runs, |ran| ran.valid()),
                count(runs, |ran| ran.serves()),
            );
            let _ = writeln!(
                text,
                "| {id} | {at_once} | {valid} | {serves} of {} |",
                runs.len()
            );
        }
        text.push('\n');
        for one in ran.iter().filter(|ran| !ran.serves()) {
            let why = match &one.missing {
                Ok(missing) => missing.join("  "),
                Err(why) => why.clone(),
            };
            let outcomes: Vec<String> = one
                .attempts
                .iter()
                .map(|attempt| word(&attempt.outcome))
                .collect();
            let _ = writeln!(text, "{} [{}]: {why}", one.name, outcomes.join(", "));
        }
    }
    text
}
