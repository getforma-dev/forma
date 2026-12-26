//! What a page in English writes for the functions of the Basic Catalog that a server leaves to the browser.
//!
//! `packages/a2ui/src/basic/functions.ts` and `date.ts` are the originals. `formats.json` has calls with the text of
//! each, and both sides are held to it: this one by `agent_evals.rs`, the page's by `scripts/agent-ui-evals.test.mjs`.
//! `None` is a call that fails on a page, which then shows nothing. The pattern `ISO` is not known here.

use serde_json::Value;

/// The months, and the days of the week from Thursday, on which 1970 began.
const MONTHS: [&str; 12] = [
    "January",
    "February",
    "March",
    "April",
    "May",
    "June",
    "July",
    "August",
    "September",
    "October",
    "November",
    "December",
];
const DAYS: [&str; 7] = [
    "Thursday",
    "Friday",
    "Saturday",
    "Sunday",
    "Monday",
    "Tuesday",
    "Wednesday",
];

/// The currencies with a sign of their own. Any other is written as its code.
const SIGNS: [(&str, &str); 4] = [("USD", "$"), ("EUR", "€"), ("GBP", "£"), ("JPY", "¥")];

/// `formatNumber`. Without `decimals` at most three are written, and none that is a zero at the end.
pub fn number(value: f64, decimals: Option<f64>, grouping: bool) -> Option<String> {
    let text = match decimals {
        Some(decimals) => rounded(value, places(decimals)?),
        None => {
            let text = rounded(value, 3);
            text.trim_end_matches('0').trim_end_matches('.').to_owned()
        }
    };
    Some(if grouping { grouped(&text) } else { text })
}

/// `formatCurrency`. Without `decimals` it has two, and yen have none.
pub fn currency(value: f64, code: &str, decimals: Option<f64>, grouping: bool) -> Option<String> {
    if code.len() != 3 || !code.bytes().all(|one| one.is_ascii_alphabetic()) {
        return None;
    }
    let code = code.to_ascii_uppercase();
    let usual = if code == "JPY" { 0.0 } else { 2.0 };
    let amount = number(value.abs(), Some(decimals.unwrap_or(usual)), grouping)?;
    let sign = SIGNS.iter().find(|(known, _)| *known == code);
    let sign = sign.map_or_else(|| format!("{code}\u{a0}"), |(_, sign)| (*sign).to_owned());
    let minus = if value < 0.0 { "-" } else { "" };
    Some(format!("{minus}{sign}{amount}"))
}

#[allow(clippy::cast_possible_truncation, clippy::cast_sign_loss)] // a whole number from 0 to 20
fn places(decimals: f64) -> Option<usize> {
    let whole = decimals.fract() == 0.0 && (0.0..=20.0).contains(&decimals);
    whole.then_some(decimals as usize)
}

/// Half of the last place goes away from zero, as in a browser: 84.5 without decimals is 85.
fn rounded(value: f64, places: usize) -> String {
    let exact = format!("{value:.places$}");
    // The text of a double is the shortest that names it, so a half that a person wrote is seen in it.
    let written = value.to_string();
    let half = written
        .split_once('.')
        .is_some_and(|(_, fraction)| fraction.len() == places + 1 && fraction.ends_with('5'));
    if !half {
        return exact;
    }
    // One digit more than the text has, so the half is above the middle.
    let above: f64 = format!("{written}1").parse().unwrap_or(value);
    format!("{above:.places$}")
}

fn grouped(text: &str) -> String {
    let (minus, text) = text
        .strip_prefix('-')
        .map_or(("", text), |text| ("-", text));
    let (whole, fraction) = text.split_at(text.find('.').unwrap_or(text.len()));
    let mut written = minus.to_owned();
    for (at, digit) in whole.chars().enumerate() {
        if at > 0 && (whole.len() - at) % 3 == 0 {
            written.push(',');
        }
        written.push(digit);
    }
    written + fraction
}

/// A moment as the clock of the page says it. The page of this evaluation is in UTC.
struct Moment {
    year: i64,
    month: usize,
    day: i64,
    /// Since midnight.
    second: i64,
    /// Since 1 January 1970.
    days: i64,
}

/// `formatDate`: an ISO 8601 text, or milliseconds since 1970, as `pattern` asks for it. Nothing for what is no date.
pub fn date(value: &Value, pattern: &str) -> Option<String> {
    let read = match value {
        Value::Number(number) => number.as_i64().map(|number| at(number.div_euclid(1_000))),
        value => value.as_str().and_then(|text| moment(text.trim())),
    };
    let Some(moment) = read else {
        return Some(String::new());
    };
    let mut written = String::new();
    let mut rest = pattern;
    while let Some(first) = rest.chars().next() {
        if let Some(quoted) = rest.strip_prefix('\'') {
            // Two quotes are one, inside a quoted text and outside.
            let mut end = quoted.find('\'')?;
            while quoted[end + 1..].starts_with('\'') && end > 0 {
                end += 2 + quoted[end + 2..].find('\'')?;
            }
            let text = quoted[..end].replace("''", "'");
            written.push_str(if text.is_empty() { "'" } else { &text });
            rest = &quoted[end + 1..];
            continue;
        }
        let width = rest.chars().take_while(|one| *one == first).count();
        if first.is_ascii_alphabetic() {
            written.push_str(&field(&moment, first, width)?);
            rest = &rest[width..];
        } else {
            written.push(first);
            rest = &rest[first.len_utf8()..];
        }
    }
    Some(written)
}

fn field(moment: &Moment, letter: char, width: usize) -> Option<String> {
    if width > 4 {
        return None;
    }
    let named = |name: &str| if width < 4 { &name[..3] } else { name }.to_owned();
    let hour = moment.second / 3_600;
    let number = match letter {
        'a' => return Some(if hour < 12 { "AM" } else { "PM" }.to_owned()),
        'E' => {
            let day = usize::try_from(moment.days.rem_euclid(7)).ok()?;
            return Some(named(DAYS[day]));
        }
        'M' if width > 2 => return Some(named(MONTHS[moment.month - 1])),
        'y' if width == 2 => moment.year % 100,
        'y' => moment.year,
        'M' => i64::try_from(moment.month).ok()?,
        'd' => moment.day,
        'H' => hour,
        'h' => (hour + 11) % 12 + 1,
        'm' => moment.second / 60 % 60,
        's' => moment.second % 60,
        _ => return None,
    };
    Some(format!("{number:0width$}"))
}

/// `2026-03`, `2026-03-04`, `2026-03-04T09:30`, with seconds and a zone or without.
fn moment(text: &str) -> Option<Moment> {
    let part = |from: usize, to: usize| -> Option<i64> {
        let digits = text.get(from..to)?;
        let all = digits.bytes().all(|one| one.is_ascii_digit());
        all.then(|| digits.parse().ok()).flatten()
    };
    let sign = |at: usize, signs: &str| text[at..].starts_with(|one| signs.contains(one));
    if !text.is_ascii() || text.len() < 7 || !sign(4, "-") {
        return None;
    }
    let (year, month) = (part(0, 4)?, part(5, 7)?);
    let mut at = 7;
    let mut day = 1;
    if text.len() >= 10 && sign(7, "-") && part(8, 10).is_some() {
        day = part(8, 10)?;
        at = 10;
    }
    let mut second = 0;
    if text.len() > at && sign(at, "T ") {
        let minutes = part(at + 4, at + 6).filter(|_| sign(at + 3, ":"))?;
        let hours = part(at + 1, at + 3)?;
        at += 6;
        let mut seconds = 0;
        if text.len() > at && sign(at, ":") {
            seconds = part(at + 1, at + 3)?;
            at += 3;
        }
        if text.len() > at && sign(at, ".") {
            let digits = text[at + 1..].bytes().take_while(u8::is_ascii_digit);
            let digits = digits.count();
            if digits == 0 {
                return None;
            }
            at += 1 + digits;
        }
        if hours > 23 || minutes > 59 || seconds > 59 {
            return None;
        }
        second = hours * 3_600 + minutes * 60 + seconds;
    }
    let zone = match &text[at..] {
        "" | "Z" => 0,
        zone if zone.len() == 6 && sign(at, "+-") && sign(at + 3, ":") => {
            let (hours, minutes) = (part(at + 1, at + 3)?, part(at + 4, at + 6)?);
            if hours > 23 || minutes > 59 {
                return None;
            }
            (hours * 3_600 + minutes * 60) * if sign(at, "-") { -1 } else { 1 }
        }
        _ => return None,
    };
    let days = days_before(year, month, day);
    if !(1..=12).contains(&month) || civil(days) != (year, usize::try_from(month).ok()?, day) {
        return None;
    }
    Some(self::at(days * 86_400 + second - zone))
}

/// The moment that is so many seconds after 1970 began.
fn at(seconds: i64) -> Moment {
    let days = seconds.div_euclid(86_400);
    let (year, month, day) = civil(days);
    Moment {
        year,
        month,
        day,
        second: seconds.rem_euclid(86_400),
        days,
    }
}

/// The days from 1 January 1970 to a day of the Gregorian calendar. The year is counted from March, so a leap day is
/// its last one.
fn days_before(year: i64, month: i64, day: i64) -> i64 {
    let year = if month <= 2 { year - 1 } else { year };
    let of_year = (153 * ((month + 9) % 12) + 2) / 5 + day - 1;
    365 * year + year.div_euclid(4) - year.div_euclid(100) + year.div_euclid(400) + of_year
        - 719_468
}

fn civil(days: i64) -> (i64, usize, i64) {
    let days = days + 719_468;
    let era = days.div_euclid(146_097);
    let of_era = days.rem_euclid(146_097);
    let year = (of_era - of_era / 1_460 + of_era / 36_524 - of_era / 146_096) / 365;
    let of_year = of_era - (365 * year + year / 4 - year / 100);
    let shifted = (5 * of_year + 2) / 153;
    let day = of_year - (153 * shifted + 2) / 5 + 1;
    let month = if shifted < 10 {
        shifted + 3
    } else {
        shifted - 9
    };
    let year = year + era * 400 + i64::from(month <= 2);
    (year, usize::try_from(month).unwrap_or(1), day)
}
