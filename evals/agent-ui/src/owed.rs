//! What a request is owed, held to a screen. There are four checks:
//!
//! | Check | Holds when |
//! |---|---|
//! | `{"reads": "52.90"}` | The words stand on the screen. A list is met by any one of its entries |
//! | `{"lacks": "Halden"}` | The words do not stand there. A list is met when none of its entries does |
//! | `{"control": "button", ...}` | The screen has a control of that kind with every fact that is named |
//! | `{"either": [[...], [...]]}` | Every check of one of the lists holds: for what can be drawn in more than one way |
//! | `{"table": {...}}` | The screen has a table with every fact that is named. `{"table": "none"}`: it has no table |
//! | `{"figure": {...}}` | The screen has a figure with every fact that is named. `{"figure": "none"}`: it has none |
//!
//! The kinds are `button`, `tab`, `field`, `switch`, `choice`, `slider`, `date` and `picture`, and `any` for
//! whatever takes a person's input. The facts of a control:
//!
//! | Fact | Holds when |
//! |---|---|
//! | `called` | Its name has the words, or one of a list |
//! | `times` | There are at least so many of them |
//! | `apart` | With `times`: so many of them send different things, so the application can tell which was pressed |
//! | `value` | It shows that: `on` or `off`, exactly the chosen options, the number, the text |
//! | `options` | It offers each of them |
//! | `range` | It goes from the first to the second |
//! | `off` | It cannot be pressed at first |
//! | `sends` | A press sends an event or opens an address. With `event`, an event of that name. With `with`, its context has each entry: `null` stands for any value |
//!
//! Words are compared without regard to capitals, to the signs of Markdown and to the zeros that end a
//! decimal. A number is never found inside a longer one.
//!
//! A table and a figure are those of the catalog "Forma Data", read from what a server writes for them.
//!
//! | Fact of a table | Holds when |
//! |---|---|
//! | `called` | Its caption has the words, or one of a list |
//! | `columns` | It has a column under each of these headings |
//! | `rows` | It shows exactly so many rows |
//! | `row` | It has a row of that name: `{"named": "Northgate", "holds": {"Parcels": 12840, "Rating": null}}`. Under each heading named in `holds` the row has that number, those words, or for `null` no value. A list of rows is met when each is there |
//! | `count` | Under it stands how many rows are shown of how many: "200 of 12,400" |
//! | `bound` | Its data is bound to that path, and not written in place |
//!
//! | Fact of a figure | Holds when |
//! |---|---|
//! | `called` | Its name has the words, or one of a list |
//! | `shows` | It shows that number, or those words |
//! | `unit` | Its number has that unit |
//! | `before` | It has that number of the period before. `false`: it has none |
//! | `bound` | Its figure is bound to that path |
//!
//! A number is compared as a number: a page writes 12840 as "12,840", and both are the same.

use serde_json::Value;

use super::screen::{Control, Figure, Kind, Screen, Table};

/// Lower case, without `*`, `#` and backticks, each run of blanks as one, and `52.90` as `52.9`.
pub fn plain(text: &str) -> String {
    let mut written = String::with_capacity(text.len());
    let mut blank = false;
    for one in text.chars() {
        match one {
            '*' | '#' | '`' => {}
            one if one.is_whitespace() || one == '\u{a0}' => blank = !written.is_empty(),
            '\u{2019}' => written.push('\''),
            one => {
                if std::mem::take(&mut blank) {
                    written.push(' ');
                }
                written.extend(one.to_lowercase());
            }
        }
    }
    // The zeros at the end of a decimal, and its point when nothing is left behind it.
    let mut short = String::with_capacity(written.len());
    let characters: Vec<char> = written.chars().collect();
    let mut at = 0;
    while at < characters.len() {
        let digits = |from: usize| {
            characters[from..]
                .iter()
                .take_while(|one| one.is_ascii_digit())
                .count()
        };
        let whole = digits(at);
        if whole == 0 {
            short.push(characters[at]);
            at += 1;
            continue;
        }
        short.extend(&characters[at..at + whole]);
        at += whole;
        let fraction = if characters.get(at) == Some(&'.') {
            digits(at + 1)
        } else {
            0
        };
        let behind = characters.get(at + 1 + fraction);
        // `1.50.2` is no decimal.
        if fraction > 0 && behind != Some(&'.') {
            let kept: String = characters[at + 1..at + 1 + fraction].iter().collect();
            let kept = kept.trim_end_matches('0');
            if !kept.is_empty() {
                short.push('.');
                short.push_str(kept);
            }
            at += 1 + fraction;
        }
    }
    short
}

/// Whether `words` stand in `text`, both plain. A number is not found inside a longer one.
pub fn stands_in(text: &str, words: &str) -> bool {
    if words.is_empty() {
        return false;
    }
    let digit = |one: Option<char>| one.is_some_and(|one| one.is_ascii_digit());
    let begins = digit(words.chars().next());
    let ends = digit(words.chars().next_back());
    text.match_indices(words).any(|(at, _)| {
        let mut before = text[..at].chars().rev();
        let mut after = text[at + words.len()..].chars();
        let (near, far) = (before.next(), before.next());
        let inside_before =
            begins && (digit(near) || (matches!(near, Some('.' | ',')) && digit(far)));
        let (near, far) = (after.next(), after.next());
        let inside_after = ends && (digit(near) || (near == Some('.') && digit(far)));
        !inside_before && !inside_after
    })
}

/// The entries of a text or of a list of texts, plain.
fn entries(value: &Value) -> Vec<String> {
    let all = match value {
        Value::Array(entries) => entries.iter().collect(),
        one => vec![one],
    };
    let written = |entry: &Value| {
        entry
            .as_str()
            .map_or_else(|| entry.to_string(), str::to_owned)
    };
    all.into_iter()
        .map(|entry| plain(&written(entry)))
        .collect()
}

fn number(text: &str) -> Option<f64> {
    text.trim().parse().ok()
}

/// Whether a control has every fact that a check names.
fn fits(control: &Control, check: &Value, screen: &Screen) -> bool {
    let wanted = check["control"].as_str().unwrap_or_default();
    let kind = match wanted {
        "button" => control.kind == Kind::Button,
        "tab" => control.kind == Kind::Tab,
        "field" => control.kind == Kind::Field,
        "switch" => control.kind == Kind::Switch,
        "choice" => control.kind == Kind::Choice,
        "slider" => control.kind == Kind::Slider,
        "date" => control.kind == Kind::Date,
        "picture" => control.kind == Kind::Picture,
        "any" => control.kind.is_input(),
        other => panic!("there is no kind of control {other:?}"),
    };
    let name = plain(&control.name);
    let shown: Vec<String> = control.value.iter().map(|value| plain(value)).collect();
    let offered: Vec<String> = control.options.iter().map(|option| plain(option)).collect();
    let facts = check.as_object().expect("a check").iter();
    kind && facts.into_iter().all(|(fact, wants)| match fact.as_str() {
        "control" | "times" | "apart" => true,
        "called" => entries(wants)
            .iter()
            .any(|words| name.contains(words.as_str())),
        "off" => control.off == (wants == true),
        "options" => entries(wants)
            .iter()
            .all(|option| offered.iter().any(|offered| stands_in(offered, option))),
        "value" => {
            let wants = entries(wants);
            match control.kind {
                Kind::Slider => number(&wants[0]).is_some_and(|wanted| {
                    shown.first().and_then(|shown| number(shown)) == Some(wanted)
                }),
                Kind::Field | Kind::Date => {
                    shown.iter().any(|shown| shown.contains(wants[0].as_str()))
                }
                _ => {
                    shown.len() == wants.len()
                        && wants
                            .iter()
                            .all(|wanted| shown.iter().any(|shown| stands_in(shown, wanted)))
                }
            }
        }
        "range" => {
            let ends = [(&wants[0], &control.least), (&wants[1], &control.most)];
            ends.iter().all(|(wanted, has)| match wanted.as_f64() {
                Some(wanted) => number(has) == Some(wanted),
                None => !has.is_empty() && has.starts_with(wanted.as_str().unwrap_or_default()),
            })
        }
        "sends" => {
            let sent = screen.sends(control);
            let event = wants.get("event").and_then(Value::as_str);
            let context = wants.get("with").and_then(Value::as_object);
            *wants != false
                && sent.iter().any(|(name, held)| {
                    event.is_none_or(|event| event == name)
                        && context
                            .into_iter()
                            .flatten()
                            .all(|(key, wanted)| match held.get(key) {
                                None => false,
                                Some(_) if wanted.is_null() => true,
                                Some(held) => entries(held) == entries(wanted),
                            })
                })
        }
        other => panic!("there is no fact {other:?} of a control"),
    })
}

/// Whether a text of the screen is what a check wants there: the same number, the words, or for `null` nothing.
fn shows(shown: &str, wanted: &Value) -> bool {
    match wanted {
        Value::Null => shown.trim().is_empty(),
        Value::Number(wanted) => {
            let shown = number(&shown.replace(',', ""));
            // Both were written from the same decimal, so they are the same or they are not.
            shown.is_some() && shown == wanted.as_f64()
        }
        wanted => entries(wanted)
            .iter()
            .any(|words| stands_in(&plain(shown), words)),
    }
}

fn called(name: &str, wanted: &Value) -> bool {
    let name = plain(name);
    entries(wanted)
        .iter()
        .any(|words| name.contains(words.as_str()))
}

/// Whether a table has every fact that a check names.
fn table_fits(table: &Table, facts: &Value, screen: &Screen) -> bool {
    let column = |heading: &str| {
        let mut headings = table.columns.iter();
        headings.position(|(label, _)| plain(label) == plain(heading))
    };
    let has_row = |wanted: &Value| {
        let name = plain(wanted["named"].as_str().expect("the name of a row"));
        let cells = wanted["holds"].as_object();
        table.rows.iter().any(|(named, held)| {
            plain(named) == name
                && cells.into_iter().flatten().all(|(heading, wanted)| {
                    // The first column is the name of the row, and the cells stand under the others.
                    let cell = column(heading).and_then(|at| held.get(at.checked_sub(1)?));
                    cell.is_some_and(|cell| shows(cell, wanted))
                })
        })
    };
    let facts = facts.as_object().expect("the facts of a table").iter();
    facts.into_iter().all(|(fact, wants)| match fact.as_str() {
        "called" => called(&table.title, wants),
        "columns" => {
            let headings = wants.as_array().expect("headings").iter();
            headings
                .into_iter()
                .all(|heading| column(heading.as_str().unwrap_or_default()).is_some())
        }
        "rows" => wants.as_u64() == u64::try_from(table.rows.len()).ok(),
        "row" => match wants {
            Value::Array(rows) => rows.iter().all(has_row),
            one => has_row(one),
        },
        "count" => entries(wants)
            .iter()
            .any(|words| stands_in(&plain(&table.count), words)),
        "bound" => screen.bound(table.component.as_deref(), "data") == wants.as_str(),
        other => panic!("there is no fact {other:?} of a table"),
    })
}

/// Whether a figure has every fact that a check names.
fn figure_fits(figure: &Figure, facts: &Value, screen: &Screen) -> bool {
    let facts = facts.as_object().expect("the facts of a figure").iter();
    facts.into_iter().all(|(fact, wants)| match fact.as_str() {
        "called" => called(&figure.label, wants),
        "shows" => shows(&figure.shows, wants),
        "unit" => plain(&figure.unit) == plain(wants.as_str().unwrap_or_default()),
        "before" => match (&figure.before, wants) {
            (before, Value::Bool(false)) => before.is_none(),
            (Some(before), wants) => shows(before, wants),
            (None, _) => false,
        },
        "bound" => screen.bound(figure.component.as_deref(), "figure") == wants.as_str(),
        other => panic!("there is no fact {other:?} of a figure"),
    })
}

/// Holds one check to a screen. `Err` says what is missing, in the words of the check.
pub fn holds(check: &Value, screen: &Screen) -> Result<(), String> {
    let text = plain(&screen.text);
    let failed = || Err(check.to_string());
    let met = |holds: bool| if holds { Ok(()) } else { failed() };
    if let Some(facts) = check.get("table") {
        return met(if facts == "none" {
            screen.tables.is_empty()
        } else {
            let mut tables = screen.tables.iter();
            tables.any(|table| table_fits(table, facts, screen))
        });
    }
    if let Some(facts) = check.get("figure") {
        return met(if facts == "none" {
            screen.figures.is_empty()
        } else {
            let mut figures = screen.figures.iter();
            figures.any(|figure| figure_fits(figure, facts, screen))
        });
    }
    if let Some(words) = check.get("reads") {
        return if entries(words).iter().any(|words| stands_in(&text, words)) {
            Ok(())
        } else {
            failed()
        };
    }
    if let Some(words) = check.get("lacks") {
        return if entries(words).iter().any(|words| stands_in(&text, words)) {
            failed()
        } else {
            Ok(())
        };
    }
    if let Some(ways) = check.get("either").and_then(Value::as_array) {
        let met = |way: &Value| {
            way.as_array()
                .is_some_and(|checks| checks.iter().all(|check| holds(check, screen).is_ok()))
        };
        return if ways.iter().any(met) {
            Ok(())
        } else {
            failed()
        };
    }
    assert!(
        check.get("control").is_some(),
        "a check is reads, lacks, control, either, table or figure: {check}"
    );
    let mut found = Vec::new();
    for control in screen
        .controls
        .iter()
        .filter(|one| fits(one, check, screen))
    {
        let sent = screen.sends(control);
        if check["apart"] != true || !found.contains(&sent) {
            found.push(sent);
        }
    }
    let times = check.get("times").and_then(Value::as_u64).unwrap_or(1);
    if u64::try_from(found.len()).is_ok_and(|found| found >= times) {
        Ok(())
    } else {
        failed()
    }
}

/// Every check of a request that a screen does not meet.
pub fn missing(owed: &[Value], screen: &Screen) -> Vec<String> {
    owed.iter()
        .filter_map(|check| holds(check, screen).err())
        .collect()
}
