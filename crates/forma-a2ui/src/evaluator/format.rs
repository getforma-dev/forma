//! The four formats the standard's own catalog uses.

/// A `format` the evaluator holds a string to.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(super) enum Format {
    /// An absolute address: a scheme, a colon, and only the characters RFC 3986 allows.
    Uri,
    /// `2026-12-23`.
    Date,
    /// `09:30`, `09:30:00.5Z`. Seconds and offset may be left out, as ISO 8601 allows and a date
    /// field writes them.
    Time,
    /// A date, a `T` and a time.
    DateTime,
}

impl Format {
    pub(super) fn named(name: &str) -> Option<Self> {
        Some(match name {
            "uri" => Self::Uri,
            "date" => Self::Date,
            "time" => Self::Time,
            "date-time" => Self::DateTime,
            _ => return None,
        })
    }

    pub(super) fn words(self) -> &'static str {
        match self {
            Self::Uri => "an absolute address",
            Self::Date => "a date",
            Self::Time => "a time",
            Self::DateTime => "a date and a time",
        }
    }

    pub(super) fn admits(self, text: &str) -> bool {
        match self {
            Self::Uri => is_uri(text),
            Self::Date => is_date(text),
            Self::Time => is_time(text),
            Self::DateTime => is_date_time(text),
        }
    }
}

pub(crate) fn is_uri(text: &str) -> bool {
    let Some((scheme, rest)) = text.split_once(':') else {
        return false;
    };
    let mut escapes = rest.split('%').skip(1);
    scheme.starts_with(|first: char| first.is_ascii_alphabetic())
        && scheme
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || b"+-.".contains(&byte))
        && !rest.is_empty()
        && rest
            .bytes()
            .all(|byte| byte.is_ascii_graphic() && !b"\"<>\\^`{|}".contains(&byte))
        && escapes.all(|escape| {
            let mut digits = escape.bytes();
            (0..2).all(|_| digits.next().is_some_and(|digit| digit.is_ascii_hexdigit()))
        })
}

/// A number of exactly `width` digits, in the range.
fn digits(text: &str, width: usize, range: std::ops::RangeInclusive<u32>) -> Option<u32> {
    let whole = text.len() == width && text.bytes().all(|byte| byte.is_ascii_digit());
    let number = whole.then(|| text.parse().ok()).flatten()?;
    range.contains(&number).then_some(number)
}

pub(crate) fn is_date(text: &str) -> bool {
    let mut parts = text.splitn(3, '-');
    let year = parts.next().and_then(|year| digits(year, 4, 0..=9999));
    let month = parts.next().and_then(|month| digits(month, 2, 1..=12));
    let (Some(year), Some(month), Some(day)) = (year, month, parts.next()) else {
        return false;
    };
    let leap = year % 4 == 0 && (year % 100 != 0 || year % 400 == 0);
    let days = match month {
        2 if leap => 29,
        2 => 28,
        4 | 6 | 9 | 11 => 30,
        _ => 31,
    };
    digits(day, 2, 1..=days).is_some()
}

pub(crate) fn is_date_time(text: &str) -> bool {
    text.split_once(['T', 't'])
        .is_some_and(|(date, time)| is_date(date) && is_time(time))
}

fn is_time(text: &str) -> bool {
    let hours_and_minutes = |text: &str| {
        text.split_once(':').is_some_and(|(hours, minutes)| {
            digits(hours, 2, 0..=23).is_some() && digits(minutes, 2, 0..=59).is_some()
        })
    };
    let clock = if let Some(clock) = text.strip_suffix(['Z', 'z']) {
        clock
    } else if let Some((clock, offset)) = text.split_once(['+', '-']) {
        if !hours_and_minutes(offset) {
            return false;
        }
        clock
    } else {
        text
    };
    let (minutes, seconds) = match clock.match_indices(':').nth(1) {
        Some((at, _)) => (clock.get(..at), clock.get(at + 1..)),
        None => (Some(clock), None),
    };
    let seconds_fit = seconds.is_none_or(|seconds| {
        let (whole, fraction) = match seconds.split_once('.') {
            Some((whole, fraction)) => (whole, Some(fraction)),
            None => (seconds, None),
        };
        // 60 is a leap second.
        digits(whole, 2, 0..=60).is_some()
            && fraction.is_none_or(|fraction| {
                !fraction.is_empty() && fraction.bytes().all(|byte| byte.is_ascii_digit())
            })
    });
    minutes.is_some_and(hours_and_minutes) && seconds_fit
}

#[cfg(test)]
mod tests {
    use super::Format;

    #[test]
    fn each_format_accepts_its_own_and_refuses_the_rest() {
        let formats = [Format::Uri, Format::Date, Format::Time, Format::DateTime];
        let samples = [
            (Format::Uri, "https://example.com/a?b=%20#c"),
            (Format::Uri, "mailto:someone@example.com"),
            (Format::Date, "2024-02-29"),
            (Format::Time, "09:30"),
            (Format::Time, "23:59:60.25Z"),
            (Format::Time, "09:30:00-05:00"),
            (Format::DateTime, "2026-12-23T09:30"),
            (Format::DateTime, "2026-12-23T09:30:00+01:00"),
        ];
        for (own, text) in samples {
            for format in formats {
                // Every time of day also reads as a scheme and a rest only if the scheme starts with a letter.
                assert_eq!(format.admits(text), format == own, "{format:?} {text}");
            }
        }
        for text in [
            "",
            "not a uri",
            "//host/a",
            "https:",
            "1a:b",
            "https://a b",
            "https://a/%2",
            "https://a/%zz",
            "https://é.example",
            "2023-02-29",
            "2026-13-01",
            "2026-1-1",
            "2026-12-23-",
            "24:00",
            "9:30",
            "09:30:",
            "09:30:00.",
            "09:30+5",
            "2026-12-23 09:30",
            "2026-12-23T",
            "+026-12-23",
        ] {
            assert!(!formats.iter().any(|format| format.admits(text)), "{text}");
        }
    }
}
