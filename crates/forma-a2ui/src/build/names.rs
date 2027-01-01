//! From a name or a sentence in a catalog to one in Rust.

/// The words of a name: at each capital, after each number, and at whatever no name can hold. The Rust types of a
/// page's props split theirs the same way.
fn words(name: &str) -> Vec<String> {
    let characters: Vec<char> = name.chars().collect();
    let mut words = vec![String::new()];
    let mut before = ' ';
    for (at, &character) in characters.iter().enumerate() {
        let follows = characters.get(at + 1).is_some_and(|c| c.is_lowercase());
        let starts = if character.is_uppercase() {
            !before.is_uppercase() || follows
        } else {
            before.is_numeric() && !character.is_numeric()
        };
        let kept = character != '_' && unicode_ident::is_xid_continue(character);
        if starts || !kept {
            words.push(String::new());
        }
        if let (true, Some(word)) = (kept, words.last_mut()) {
            word.push(character);
        }
        before = character;
    }
    words.retain(|word| !word.is_empty());
    words
}

/// An identifier may not start with every character that it may hold.
fn started(name: String) -> Option<String> {
    let first = name.chars().next()?;
    Some(if unicode_ident::is_xid_start(first) {
        name
    } else {
        format!("_{name}")
    })
}

/// `summaryTable` as `SummaryTable`. `None` when nothing in the name can stand in a Rust name.
pub(super) fn camel(name: &str) -> Option<String> {
    let mut whole = String::new();
    for word in words(name) {
        let numeric = |c: Option<char>| c.is_some_and(char::is_numeric);
        // 16:9 is not 169.
        if numeric(whole.chars().last()) && numeric(word.chars().next()) {
            whole.push('_');
        }
        let mut characters = word.chars();
        whole.extend(characters.next().into_iter().flat_map(char::to_uppercase));
        whole.extend(characters.flat_map(char::to_lowercase));
    }
    if whole == "Self" {
        whole.push('_');
    }
    started(whole)
}

/// The names that a generated file uses itself: from the prelude, and as the parameters of an `impl`. Those of a
/// builder are `R1`, `R2` and so on.
const USED: [&str; 7] = ["String", "Into", "From", "Vec", "Some", "None", "T"];

/// The name of a type. One that the file itself uses gets an underscore.
pub(super) fn type_name(name: &str) -> Option<String> {
    camel(name).map(unused)
}

/// The name of a type for the part `part` of the type `whole`.
pub(super) fn part_name(whole: &str, part: &str) -> String {
    // The underscore of a name that is taken stands only at the end.
    unused(whole.trim_end_matches('_').to_owned() + part.trim_matches('_'))
}

fn unused(mut name: String) -> String {
    let parameter = name.strip_prefix('R');
    let parameter = parameter.is_some_and(|rest| rest.parse::<usize>().is_ok());
    if parameter || USED.contains(&name.as_str()) {
        name.push('_');
    }
    name
}

/// Every keyword of the editions up to 2024.
const KEYWORDS: [&str; 52] = [
    "abstract", "as", "async", "await", "become", "box", "break", "const", "continue", "crate",
    "do", "dyn", "else", "enum", "extern", "false", "final", "fn", "for", "gen", "if", "impl",
    "in", "let", "loop", "macro", "match", "mod", "move", "mut", "override", "priv", "pub", "ref",
    "return", "self", "static", "struct", "super", "trait", "true", "try", "type", "typeof",
    "unsafe", "unsized", "use", "virtual", "where", "while", "yield", "union",
];

/// `displayStyle` as `display_style`, `type` as `r#type`. A name in `taken` gets an underscore.
pub(super) fn snake(name: &str, taken: &[&str]) -> Option<String> {
    let words: Vec<String> = words(name).iter().map(|it| it.to_lowercase()).collect();
    let whole = words.join("_");
    // The three that cannot be raw.
    if taken.contains(&whole.as_str()) || ["crate", "self", "super"].contains(&whole.as_str()) {
        return Some(whole + "_");
    }
    if KEYWORDS.contains(&whole.as_str()) {
        return Some(format!("r#{whole}"));
    }
    started(whole)
}

/// A catalog's sentence as the lines of a documentation comment.
///
/// It is somebody's text, so it stays text: rustdoc finds no link, no markup and no code in it. Else
/// `cargo test` would run a block of code that a catalog brought along.
pub(super) fn prose(text: &str) -> Vec<String> {
    let mut lines: Vec<String> = Vec::new();
    // What is written as a space at the start of a line would hide the marker behind it.
    let blank = |c: char| c.is_whitespace() || invisible(c);
    for line in text.split(['\n', '\r']).map(|it| it.trim_matches(blank)) {
        if !line.is_empty() || lines.last().is_some_and(|last| !last.is_empty()) {
            lines.push(escaped(line));
        }
    }
    while lines.last().is_some_and(String::is_empty) {
        lines.pop();
    }
    lines
}

/// A word of a catalog as code.
pub(super) fn code(text: &str) -> String {
    let plain = |c: char| {
        if c == '`' {
            '\''
        } else if invisible(c) {
            ' '
        } else {
            c
        }
    };
    format!("`{}`", text.chars().map(plain).collect::<String>())
}

fn escaped(line: &str) -> String {
    let spans = !line.contains("``") && line.matches('`').count() % 2 == 0;
    let mut code = false;
    let mut out = String::new();
    // Where a list, a heading or a quote would start.
    let marker = line.trim_start_matches(|c: char| c.is_ascii_digit());
    let numbered = marker.len() < line.len() && marker.starts_with(['.', ')']);
    let numbered = numbered.then(|| line.len() - marker.len());
    for (at, character) in line.char_indices() {
        if character == '`' && spans {
            code = !code;
        } else if !code {
            let leads = at == 0 && "-+#~=|".contains(character) || Some(at) == numbered;
            let address = line.get(at..).is_some_and(|rest| rest.starts_with("://"));
            if leads || address || "\\`*[]<>".contains(character) {
                out.push('\\');
            }
        }
        out.push(if invisible(character) { ' ' } else { character });
    }
    out
}

/// Control characters, and those that turn the direction of a text, which rustc refuses in a comment.
fn invisible(character: char) -> bool {
    character.is_control()
        || matches!(character, '\u{2028}'..='\u{202e}' | '\u{2066}'..='\u{2069}' | '\u{200e}' | '\u{200f}' | '\u{61c}')
}
