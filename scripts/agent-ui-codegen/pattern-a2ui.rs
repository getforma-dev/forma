//! The string patterns of the schemas, each matched by code written for it, so
//! that the crate needs no regular expression engine.

/// A string pattern from the schemas.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
#[non_exhaustive]
pub enum Pattern {
    /// `^[\p{XID_Start}_][\p{XID_Continue}]*$`: a Unicode identifier (UAX #31).
    Identifier,
    /// `^[^@]`: a function that is not a reserved system function.
    FunctionName,
    /// `^(?!@([^@]|$))`: a property name that is not reserved. A leading `@@` escapes one `@`.
    NotReserved,
    /// `^(?!Surface$)`: any component but the reserved container.
    NotSurface,
    /// `^(?!(VALIDATION_FAILED|UNALLOWED_PARENT|UNALLOWED_CHILD)$)`: an error code that needs no path.
    NotValidation,
    /// A version: `1.0`, `1.0.2`, `1.0.0-rc.1+build.5`.
    Version,
}

impl Pattern {
    /// The pattern in words, for an issue.
    pub(super) fn name(self) -> &'static str {
        match self {
            Self::Identifier => "a Unicode identifier",
            Self::FunctionName => "a function name that does not start with @",
            Self::NotReserved => "a name that does not start with a single @",
            Self::NotSurface => "any component but Surface",
            Self::NotValidation => "an error code that is not a validation code",
            Self::Version => "a version such as 1.0",
        }
    }

    /// Whether the text matches.
    pub(super) fn matches(self, text: &str) -> bool {
        match self {
            Self::Identifier => {
                let mut characters = text.chars();
                characters
                    .next()
                    .is_some_and(|first| first == '_' || unicode_ident::is_xid_start(first))
                    && characters.all(unicode_ident::is_xid_continue)
            }
            Self::FunctionName => !text.is_empty() && !text.starts_with('@'),
            Self::NotReserved => !text.starts_with('@') || text.starts_with("@@"),
            Self::NotSurface => text != "Surface",
            Self::NotValidation => !matches!(
                text,
                "VALIDATION_FAILED" | "UNALLOWED_PARENT" | "UNALLOWED_CHILD"
            ),
            Self::Version => is_version(text),
        }
    }
}

/// Two or three whole numbers, then an optional `-` part and an optional `+` part.
fn is_version(text: &str) -> bool {
    let whole = |part: &str| {
        part.bytes().all(|byte| byte.is_ascii_digit())
            && (part == "0" || !(part.is_empty() || part.starts_with('0')))
    };
    let named = |part: &str| {
        !part.is_empty()
            && part
                .bytes()
                .all(|byte| byte.is_ascii_alphanumeric() || byte == b'-')
    };
    let (text, build) = match text.split_once('+') {
        Some((text, build)) => (text, Some(build)),
        None => (text, None),
    };
    let (numbers, before) = match text.split_once('-') {
        Some((numbers, before)) => (numbers, Some(before)),
        None => (text, None),
    };
    matches!(numbers.split('.').count(), 2 | 3)
        && numbers.split('.').all(whole)
        && build.is_none_or(|build| build.split('.').all(named))
        // A part that is all digits is a number, and a number has no leading zero.
        && before.is_none_or(|before| {
            before.split('.').all(|part| {
                named(part) && (whole(part) || !part.bytes().all(|byte| byte.is_ascii_digit()))
            })
        })
}
