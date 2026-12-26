//! What a model is told about an answer that was refused.

use serde_json::Value;

use super::tool::TOOL;
use crate::Problem;

/// How many problems one report names. The rest often follow from them.
const MAX_REPORTED: usize = 10;

/// Why nothing of an answer is used.
pub(super) enum Refusal {
    /// It could not be read as the arguments of the tool. What the model is told.
    Unreadable(String),
    /// Something in the answer was refused, or the finished surface was.
    Refused {
        /// The components of the answer, for a problem that has a place in it. `None` for a problem of the
        /// surface as a whole.
        components: Option<Value>,
        problems: Vec<Problem>,
        /// Where the first problem is, for a log.
        place: Option<String>,
    },
}

/// The message to the model. It quotes the answer when there is one to quote, because the model has to
/// write all of it again.
pub(super) fn report(refusal: &Refusal, answer: Option<&str>, instructions: &[&str]) -> String {
    let mut text = String::new();
    if let Some(answer) = answer {
        text.push_str("Your last call had these arguments:\n");
        text.push_str(answer);
        text.push_str("\n\n");
    }
    text.push_str("The application refused your last call, and nothing of it was drawn.\n");
    match refusal {
        Refusal::Unreadable(says) => text.push_str(says),
        Refusal::Refused {
            components,
            problems,
            ..
        } => {
            for problem in problems.iter().take(MAX_REPORTED) {
                text.push_str(&line(problem, components.as_ref(), instructions));
            }
            if problems.len() > MAX_REPORTED {
                let more = problems.len() - MAX_REPORTED;
                text.push_str(&format!("- and {more} more\n"));
            }
        }
    }
    text.push_str(&format!(
        "\nCall `{TOOL}` again with all of it, corrected. Send what was right again too."
    ));
    text
}

/// The place in the arguments, the code, what is wrong, and what the instructions of the component's catalog say
/// about the setting. No two catalogs of a kit have a component of one name.
fn line(problem: &Problem, components: Option<&Value>, instructions: &[&str]) -> String {
    let code = serde_json::to_value(&problem.code).unwrap_or_default();
    let code = code.as_str().unwrap_or_default();
    let about = match &problem.component_id {
        Some(id) => format!("{code}, component {id:?}"),
        None => code.to_owned(),
    };
    // Most sentences begin with the path, and then it is not written twice.
    let says = problem.message.strip_prefix(&problem.path);
    let says = says.unwrap_or(&problem.message).trim_start();
    let in_answer = components.is_some() && !problem.path.is_empty();
    let mut line = if in_answer {
        format!("- {}: {says} ({about})\n", problem.path)
    } else {
        format!("- {says} ({about})\n")
    };
    let setting = components.and_then(|components| setting(&problem.path, components));
    let expected = setting.and_then(|(kind, name)| {
        let mut texts = instructions.iter();
        texts.find_map(|text| signature(text, kind, name))
    });
    if let Some(expected) = expected {
        line.push_str(&format!("  Expected: {}\n", expected.trim_start()));
    }
    line
}

/// The component and the setting that a path such as `/components/3/text` leads to.
fn setting<'a>(path: &'a str, components: &'a Value) -> Option<(&'a str, &'a str)> {
    let mut segments = path.strip_prefix("/components/")?.split('/');
    let index: usize = segments.next()?.parse().ok()?;
    let name = segments.next()?;
    let kind = components.get(index)?.get("component")?;
    Some((kind.as_str()?, name))
}

/// The lines about one setting in the generated `instructions.md`, which writes a component as
/// `Name {`, its settings two spaces in, and `}`.
fn signature<'a>(instructions: &'a str, kind: &str, name: &str) -> Option<&'a str> {
    let head = format!("\n{kind} {{\n");
    let block = &instructions[instructions.find(&head)? + head.len()..];
    let block = &block[..block.find("\n}")?];
    let starts = |line: &str| {
        let line = line.strip_prefix("  ").unwrap_or_default();
        !line.starts_with([' ', '}'])
    };
    let is_setting = |line: &str| {
        let line = line.trim_start().trim_start_matches('"');
        let rest = line.strip_prefix(name).unwrap_or_default();
        rest.trim_start_matches('"').starts_with([':', '?'])
    };
    let mut at = 0;
    let mut from = None;
    for line in block.split_inclusive('\n') {
        match from {
            None if starts(line) && is_setting(line) => from = Some(at),
            Some(from) if starts(line) => return block[from..at].trim_end().into(),
            _ => {}
        }
        at += line.len();
    }
    from.map(|from| block[from..].trim_end())
}

#[cfg(test)]
mod tests {
    use super::*;

    const INSTRUCTIONS: &str = "## Components\n\nRow {\n  text: string  // Not this one.\n}\n\nTable {\n  \"@checks\"?: CheckRule[]  // Rules.\n  rows: {\n    id: string  // A name.\n  }[] | DataBinding  // The rows.\n  textual: number\n  text?: string  // The text.\n}\n";

    #[test]
    fn a_setting_is_found_whole_and_in_its_own_component() {
        let of = |name| signature(INSTRUCTIONS, "Table", name);
        assert_eq!(of("text"), Some("  text?: string  // The text."));
        assert_eq!(
            of("@checks"),
            Some("  \"@checks\"?: CheckRule[]  // Rules.")
        );
        let rows = "  rows: {\n    id: string  // A name.\n  }[] | DataBinding  // The rows.";
        assert_eq!(of("rows"), Some(rows));
        assert_eq!(of("id"), None);
        assert_eq!(of(""), None);
        assert_eq!(signature(INSTRUCTIONS, "Other", "text"), None);
    }
}
