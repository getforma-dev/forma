//! The string patterns of the schema, each matched by code written for it, so
//! that the crate needs no regular expression engine.

/// A string pattern from the schema.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
#[non_exhaustive]
pub enum Pattern {
    /// `^(/([^/~]|~[01])*)*$`: an RFC 6901 JSON Pointer.
    JsonPointer,
}

impl Pattern {
    /// The pattern in words, for an issue.
    pub(super) fn name(self) -> &'static str {
        match self {
            Self::JsonPointer => "a JSON Pointer",
        }
    }

    /// Whether the text matches.
    pub(super) fn matches(self, text: &str) -> bool {
        match self {
            Self::JsonPointer => {
                let mut characters = text.chars();
                let mut well_escaped = true;
                while let Some(character) = characters.next() {
                    if character == '~' {
                        well_escaped &= matches!(characters.next(), Some('0' | '1'));
                    }
                }
                well_escaped && (text.is_empty() || text.starts_with('/'))
            }
        }
    }
}
