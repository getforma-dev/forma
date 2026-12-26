//! A small part of Markdown, read into a tree of elements and texts: the reader of
//! `packages/a2ui/src/basic/markdown.ts`, line for line, so that a server writes the elements that a page draws.
//! `spec/agent-ui/corpus/markdown/cases.json` holds both to one list of cases.
//!
//! No HTML, no picture, no link: what they say is text. The time is in proportion to the length of the text, whatever
//! is in it, and nothing here calls itself: marks nest [`MAX_NESTING`] deep, and so do lists.
//!
//! A page counts a text in the units of UTF-16. Every mark is ASCII, so the places are the same in UTF-8. Where the
//! page looks at the unit beside a mark, a character past U+FFFF shows it half of itself, which is neither a space nor
//! a letter. That is kept.

use std::collections::HashMap;

use serde_json::{json, Value};

use crate::regex::is_space;

/// Marks inside marks, and lists inside lists. What is deeper is text, or stands on the last level.
pub(crate) const MAX_NESTING: usize = 8;

/// A text, or an element with what stands in it.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) enum Node {
    Text(String),
    Element(Element),
}

/// One of `p`, `h1` to `h6`, `ul`, `ol`, `li`, `pre`, `code`, `em` and `strong`.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct Element {
    pub(crate) tag: &'static str,
    /// The first number of an ordered list, where it is not 1.
    pub(crate) start: Option<u32>,
    pub(crate) nodes: Vec<Node>,
}

/// Adds nodes, with one text where two meet.
pub(crate) fn append(nodes: &mut Vec<Node>, more: impl IntoIterator<Item = Node>) {
    for node in more {
        match (nodes.last_mut(), node) {
            (Some(Node::Text(last)), Node::Text(text)) => last.push_str(&text),
            (_, Node::Text(text)) if text.is_empty() => {}
            (_, node) => nodes.push(node),
        }
    }
}

/// A block while the text is read. The lists that are open point into the tree, so its elements have numbers here.
struct Block {
    tag: &'static str,
    start: Option<u32>,
    nodes: Vec<Part>,
}

enum Part {
    /// A text, or an element of a line.
    Node(Node),
    /// Another block, by its number.
    Block(usize),
}

/// `trim` of a page: its set of spaces is another one than Rust's.
fn trim_start(text: &str) -> &str {
    text.trim_start_matches(is_space)
}
fn trim_end(text: &str) -> &str {
    text.trim_end_matches(is_space)
}
fn trim(text: &str) -> &str {
    trim_end(trim_start(text))
}

/// How many bytes at the start are spaces and tabs.
fn blanks(text: &str) -> usize {
    text.bytes()
        .take_while(|byte| matches!(byte, b' ' | b'\t'))
        .count()
}

/// How often the byte at the start stands there in a row.
fn run(text: &str) -> usize {
    let bytes = text.as_bytes();
    bytes.iter().take_while(|byte| **byte == bytes[0]).count()
}

/// Whether something that is no space follows: `(?=\S)`.
fn goes_on(text: &str) -> bool {
    text.chars().next().is_some_and(|next| !is_space(next))
}

/// `^ {0,3}(#{1,6})[ \t]+(?=\S)`: the level, and how long the marks are with the spaces around them.
fn heading(line: &str) -> Option<(usize, usize)> {
    let indent = line.bytes().take_while(|byte| *byte == b' ').count();
    let rest = line.get(indent..)?;
    let level = rest.bytes().take_while(|byte| *byte == b'#').count();
    let after = rest.get(level..)?;
    let space = blanks(after);
    let found = indent <= 3 && (1..=6).contains(&level) && space > 0 && goes_on(&after[space..]);
    found.then_some((level, indent + level + space))
}

/// `^([ \t]*)(?:[-*+]|(\d{1,9})[.)])[ \t]+(?=\S)`: the indent, the number of an ordered item, and how long the mark is
/// with the spaces around it.
fn item(line: &str) -> Option<(usize, Option<u32>, usize)> {
    let space = blanks(line);
    let rest = &line[space..];
    let digits = rest.bytes().take_while(u8::is_ascii_digit).count();
    let (number, mark) = match (rest.as_bytes().first(), rest.as_bytes().get(digits)) {
        (Some(b'-' | b'*' | b'+'), _) => (None, 1),
        // More digits than nine are no item.
        (_, Some(b'.' | b')')) if (1..=9).contains(&digits) => {
            (Some(rest[..digits].parse::<u32>().ok()?), digits + 1)
        }
        _ => return None,
    };
    let after = &rest[mark..];
    let gap = blanks(after);
    let indent = line[..space]
        .bytes()
        .map(|byte| if byte == b'\t' { 4 } else { 1 })
        .sum();
    (gap > 0 && goes_on(&after[gap..])).then_some((indent, number, space + mark + gap))
}

/// `^ {0,3}(`{3,}|~{3,})`: the marks of a fence.
fn fence(line: &str) -> Option<&str> {
    let indent = line.bytes().take_while(|byte| *byte == b' ').count();
    let rest = line.get(indent..)?;
    let length = match rest.as_bytes().first() {
        Some(b'`' | b'~') => run(rest),
        _ => 0,
    };
    (indent <= 3 && length >= 3).then(|| &rest[..length])
}

/// A heading may be closed with the marks it was opened with.
fn without_closing(text: &str) -> &str {
    let end = text.trim_end_matches('#').len();
    let before = text[..end].chars().next_back();
    if end < text.len() && before.is_none_or(is_space) {
        trim_end(&text[..end])
    } else {
        text
    }
}

/// The lines of a text: it ends one at `\r\n`, at `\r` and at `\n`.
fn lines(text: &str) -> Vec<&str> {
    let mut all = Vec::new();
    let mut from = 0;
    let bytes = text.as_bytes();
    let mut at = 0;
    while at < bytes.len() {
        let ends = match bytes[at] {
            b'\r' if bytes.get(at + 1) == Some(&b'\n') => 2,
            b'\r' | b'\n' => 1,
            _ => 0,
        };
        if ends > 0 {
            all.push(&text[from..at]);
            from = at + ends;
        }
        at += ends.max(1);
    }
    all.push(&text[from..]);
    all
}

/// Reads a text. The second answer is how many elements were made, for whoever counts them.
pub(crate) fn read(text: &str) -> (Vec<Node>, usize) {
    let mut made = 0;
    // The first block holds what stands at the top.
    let mut blocks = vec![Block {
        tag: "",
        start: None,
        nodes: Vec::new(),
    }];
    let mut block = |blocks: &mut Vec<Block>, tag: &'static str, start: Option<u32>| {
        made += 1;
        blocks.push(Block {
            tag,
            start,
            nodes: Vec::new(),
        });
        blocks.len() - 1
    };
    // The lines of the paragraph or the item that is being read, and the block that its nodes go to.
    let mut pending: Vec<&str> = Vec::new();
    let mut into: Option<usize> = None;
    // The lists that are open, from the outside in: the indent and the block of each.
    let mut lists: Vec<(usize, usize)> = Vec::new();
    let mut inline_made = 0;

    macro_rules! end {
        () => {
            if let Some(target) = into.take() {
                let nodes = read_inline(&pending.join("\n"), &mut inline_made);
                let mut own = Vec::new();
                append(&mut own, nodes);
                let held = &mut blocks[target].nodes;
                // Where an item goes on, its text meets what it has already.
                for node in own {
                    match (held.last_mut(), node) {
                        (Some(Part::Node(Node::Text(last))), Node::Text(text)) => {
                            last.push_str(&text);
                        }
                        (_, node) => held.push(Part::Node(node)),
                    }
                }
            }
            pending.clear();
        };
    }
    // The last entry of a list, which is the item that text and lists inside it go to.
    let last_item = |blocks: &[Block], lists: &[(usize, usize)]| -> Option<usize> {
        let (_, list) = lists.last()?;
        match blocks[*list].nodes.last()? {
            Part::Block(entry) => Some(*entry),
            Part::Node(_) => None,
        }
    };

    let all = lines(text);
    let mut at = 0;
    while at < all.len() {
        let line = all[at];
        at += 1;
        // The name of a language has no backtick. With one, it is code in a line of text.
        let opens = fence(line).filter(|marks| {
            !(marks.starts_with('`') && trim_start(line)[marks.len()..].contains('`'))
        });
        if let Some(marks) = opens {
            end!();
            lists.clear();
            let mut code: Vec<&str> = Vec::new();
            while at < all.len() {
                let next = all[at];
                at += 1;
                let closes = fence(next).is_some_and(|found| found.starts_with(marks))
                    && trim(next).bytes().all(|byte| matches!(byte, b'`' | b'~'));
                if closes {
                    break;
                }
                code.push(next);
            }
            let inside = block(&mut blocks, "code", None);
            // A block without a line holds no text.
            let text = code.join("\n");
            if !text.is_empty() {
                blocks[inside].nodes.push(Part::Node(Node::Text(text)));
            }
            let around = block(&mut blocks, "pre", None);
            blocks[around].nodes.push(Part::Block(inside));
            blocks[0].nodes.push(Part::Block(around));
            continue;
        }
        if trim(line).is_empty() {
            // A list goes on after an empty line, a paragraph does not.
            end!();
            continue;
        }
        if let Some((level, marks)) = heading(line) {
            end!();
            lists.clear();
            const TAGS: [&str; 6] = ["h1", "h2", "h3", "h4", "h5", "h6"];
            let made_here = block(&mut blocks, TAGS[level - 1], None);
            blocks[0].nodes.push(Part::Block(made_here));
            let words = without_closing(trim_end(&line[marks..]));
            let mut nodes = Vec::new();
            append(&mut nodes, read_inline(words, &mut inline_made));
            blocks[made_here]
                .nodes
                .extend(nodes.into_iter().map(Part::Node));
            continue;
        }
        if let Some((indent, number, mark)) = item(line) {
            end!();
            let tag = if number.is_some() { "ol" } else { "ul" };
            while lists.len() > 1 && lists.last().is_some_and(|(open, _)| *open > indent) {
                lists.pop();
            }
            let open = lists.last().copied();
            // Two more than the list it is in begin one inside it.
            let is_inside =
                open.is_some_and(|(around, _)| indent > around + 1) && lists.len() < MAX_NESTING;
            let same = open.filter(|(_, list)| !is_inside && blocks[*list].tag == tag);
            let list = match same {
                Some((_, list)) => list,
                None => {
                    let list = block(&mut blocks, tag, number.filter(|number| *number != 1));
                    if open.is_some() && !is_inside {
                        lists.pop();
                    }
                    let around = last_item(&blocks, &lists).unwrap_or(0);
                    blocks[around].nodes.push(Part::Block(list));
                    lists.push((indent, list));
                    list
                }
            };
            let entry = block(&mut blocks, "li", None);
            blocks[list].nodes.push(Part::Block(entry));
            pending.push(&line[mark..]);
            into = Some(entry);
            continue;
        }
        if into.is_none() {
            // After an empty line, text at the margin is no longer part of the list.
            let last = if line.starts_with([' ', '\t']) {
                last_item(&blocks, &lists)
            } else {
                None
            };
            if last.is_none() {
                lists.clear();
            }
            let paragraph = block(&mut blocks, "p", None);
            blocks[last.unwrap_or(0)].nodes.push(Part::Block(paragraph));
            into = Some(paragraph);
        }
        pending.push(trim(line));
    }
    end!();
    let total = made + inline_made;
    (grown(blocks), total)
}

/// The tree of the blocks. A block stands in one place, and after the blocks it stands in: so each is whole when the
/// one around it takes it, from the last to the first.
fn grown(mut blocks: Vec<Block>) -> Vec<Node> {
    let mut whole: Vec<Option<Vec<Node>>> = (0..blocks.len()).map(|_| None).collect();
    // A block is made after the one that it is put into, but for the code of a fence, which is made before its `pre`.
    // So an order by depth is needed: the children of each are done before it, with a list of what is still to do.
    let mut order: Vec<usize> = Vec::with_capacity(blocks.len());
    let mut todo = vec![0];
    while let Some(next) = todo.pop() {
        order.push(next);
        for part in &blocks[next].nodes {
            if let Part::Block(inner) = part {
                todo.push(*inner);
            }
        }
    }
    for number in order.into_iter().rev() {
        let parts = std::mem::take(&mut blocks[number].nodes);
        let mut nodes = Vec::with_capacity(parts.len());
        for part in parts {
            match part {
                Part::Node(node) => nodes.push(node),
                Part::Block(inner) => nodes.push(Node::Element(Element {
                    tag: blocks[inner].tag,
                    start: blocks[inner].start,
                    nodes: whole[inner].take().unwrap_or_default(),
                })),
            }
        }
        whole[number] = Some(nodes);
    }
    whole[0].take().unwrap_or_default()
}

/// Marks that may turn out to open something. `size` is 1 for emphasis and 2 for strong.
struct Open {
    mark: u8,
    size: usize,
    /// What the marks are when nothing closes them.
    text: &'static str,
    nodes: Vec<Node>,
}

/// A letter or a digit, as a page asks about one unit: `[\p{Alpha}\p{N}]`. Half of a character past U+FFFF is neither.
fn is_word(character: char) -> bool {
    (character as u32) <= 0xFFFF && character.is_alphanumeric()
}

/// `\]\((?:[^()\s]|\([^()\s]*\))*(?:[ \t]+"[^"]*")?\)` at the start: the address of a link or of a picture, right after
/// its text. It is not used. Gives its length.
fn target(text: &str) -> Option<usize> {
    let bytes = text.as_bytes();
    if !text.starts_with("](") {
        return None;
    }
    let plain = |character: char| !matches!(character, '(' | ')') && !is_space(character);
    let mut at = 2;
    loop {
        let rest = &text[at..];
        let next = rest.chars().next()?;
        if plain(next) {
            at += next.len_utf8();
        } else if next == '(' {
            let inner = rest[1..].find(|character| !plain(character))?;
            if rest.as_bytes()[1 + inner] != b')' {
                break;
            }
            at += inner + 2;
        } else {
            break;
        }
    }
    // A title in quotes may follow.
    let gap = blanks(&text[at..]);
    let titled = (gap > 0 && bytes.get(at + gap) == Some(&b'"'))
        .then(|| text[at + gap + 1..].find('"'))
        .flatten()
        .map(|length| at + gap + 1 + length + 1)
        .filter(|end| bytes.get(*end) == Some(&b')'));
    match titled {
        Some(end) => Some(end + 1),
        None => (bytes.get(at) == Some(&b')')).then_some(at + 1),
    }
}

/// The marks in a line of text: emphasis, strong, code, and the words of a link or a picture.
fn read_inline(text: &str, made: &mut usize) -> Vec<Node> {
    let bytes = text.as_bytes();
    let mut root: Vec<Node> = Vec::new();
    let mut open: Vec<Open> = Vec::new();
    // For each length of a run of backticks, where the runs are that are still ahead. The next one is last.
    let mut ticks: HashMap<usize, Vec<usize>> = HashMap::new();
    let mut runs = Vec::new();
    let mut at = 0;
    while at < bytes.len() {
        if bytes[at] == b'`' {
            let length = run(&text[at..]);
            runs.push((length, at));
            at += length;
        } else {
            at += 1;
        }
    }
    for (length, index) in runs.into_iter().rev() {
        ticks.entry(length).or_default().push(index);
    }
    let mut plain = String::new();

    fn flush(plain: &mut String, open: &mut [Open], root: &mut Vec<Node>) {
        if !plain.is_empty() {
            let nodes = open.last_mut().map_or(root, |last| &mut last.nodes);
            append(nodes, [Node::Text(std::mem::take(plain))]);
        }
    }
    /// Closes what is open down to `depth`: it was only text.
    fn give_up(depth: usize, plain: &mut String, open: &mut Vec<Open>, root: &mut Vec<Node>) {
        flush(plain, open, root);
        while open.len() > depth {
            let Some(Open {
                mark,
                size,
                text,
                nodes: inner,
            }) = open.pop()
            else {
                break;
            };
            let marks = if mark == b'[' {
                text.to_owned()
            } else {
                char::from(mark).to_string().repeat(size)
            };
            let nodes = open.last_mut().map_or(&mut *root, |last| &mut last.nodes);
            append(nodes, std::iter::once(Node::Text(marks)).chain(inner));
        }
    }
    /// The innermost mark of a kind that is open.
    fn last_open(open: &[Open], mark: u8) -> Option<usize> {
        open.iter().rposition(|each| each.mark == mark)
    }

    let mut at = 0;
    while at < bytes.len() {
        let byte = bytes[at];
        if byte == b'\\' && bytes.get(at + 1).is_some_and(u8::is_ascii_punctuation) {
            plain.push(char::from(bytes[at + 1]));
            at += 2;
            continue;
        }
        if byte == b'`' {
            let length = run(&text[at..]);
            let from = at + length;
            let ahead = ticks.entry(length).or_default();
            while ahead.last().is_some_and(|next| *next < from) {
                ahead.pop();
            }
            match ahead.last().copied() {
                None => {
                    plain.push_str(&text[at..from]);
                    at = from;
                }
                Some(to) => {
                    let code = &text[from..to];
                    flush(&mut plain, &mut open, &mut root);
                    // One space on each side leaves room for a backtick, and is no part of the code.
                    let spaced =
                        code.starts_with(' ') && code.ends_with(' ') && !trim(code).is_empty();
                    let code = if spaced {
                        &code[1..code.len() - 1]
                    } else {
                        code
                    };
                    *made += 1;
                    let nodes = open.last_mut().map_or(&mut root, |last| &mut last.nodes);
                    nodes.push(Node::Element(Element {
                        tag: "code",
                        start: None,
                        nodes: vec![Node::Text(code.to_owned())],
                    }));
                    at = to + length;
                }
            }
            continue;
        }
        if byte == b'*' || byte == b'_' {
            let length = run(&text[at..]);
            let before = text[..at].chars().next_back();
            let after = text[at + length..].chars().next();
            // A line under a word, as in `snake_case`, is no mark.
            let in_word = byte == b'_' && before.is_some_and(is_word) && after.is_some_and(is_word);
            let mut left = length;
            if !before.is_none_or(is_space) && !in_word {
                // Closes emphasis with some of the marks that are there, as CommonMark does.
                while left > 0 {
                    let Some(found_at) = last_open(&open, byte) else {
                        break;
                    };
                    let size = left.min(2);
                    // `***a** b*`: the three were opened as two and one, and are closed as one and two.
                    if found_at > 0 && open[found_at].size != size {
                        let (around, found) = open.split_at_mut(found_at);
                        let (around, found) = (&mut around[found_at - 1], &mut found[0]);
                        if around.mark == byte && around.size == size && around.nodes.is_empty() {
                            std::mem::swap(&mut around.size, &mut found.size);
                        }
                    }
                    give_up(found_at + 1, &mut plain, &mut open, &mut root);
                    let Some(found) = open.pop() else {
                        break;
                    };
                    let taken = size.min(found.size);
                    *made += 1;
                    let inner = Node::Element(Element {
                        tag: if taken == 2 { "strong" } else { "em" },
                        start: None,
                        nodes: found.nodes,
                    });
                    // `**a* b*`: one of the two is still open.
                    if taken < found.size {
                        open.push(Open {
                            mark: found.mark,
                            size: found.size - taken,
                            text: found.text,
                            nodes: vec![inner],
                        });
                    } else {
                        let nodes = open.last_mut().map_or(&mut root, |last| &mut last.nodes);
                        append(nodes, [inner]);
                    }
                    left -= taken;
                }
            }
            let opens = !after.is_none_or(is_space) && !in_word;
            let room = if opens {
                MAX_NESTING.saturating_sub(open.len())
            } else {
                0
            };
            // The ones that find no room come first, so that the others stand at the word.
            let spare = left.saturating_sub(room * 2);
            let written = if opens { spare } else { left };
            plain.extend(std::iter::repeat_n(char::from(byte), written));
            if opens {
                left -= spare;
                while left > 0 {
                    flush(&mut plain, &mut open, &mut root);
                    open.push(Open {
                        mark: byte,
                        size: left.min(2),
                        text: "",
                        nodes: Vec::new(),
                    });
                    left = left.saturating_sub(2);
                }
            }
            at += length;
            continue;
        }
        let picture = byte == b'!' && bytes.get(at + 1) == Some(&b'[');
        if (byte == b'[' || picture) && open.len() < MAX_NESTING {
            flush(&mut plain, &mut open, &mut root);
            open.push(Open {
                mark: b'[',
                size: 1,
                text: if picture { "![" } else { "[" },
                nodes: Vec::new(),
            });
            at += if picture { 2 } else { 1 };
            continue;
        }
        if byte == b']' {
            let depth = last_open(&open, b'[');
            if let Some(depth) = depth {
                if let Some(length) = target(&text[at..]) {
                    give_up(depth + 1, &mut plain, &mut open, &mut root);
                    if let Some(Open { nodes: inner, .. }) = open.pop() {
                        let nodes = open.last_mut().map_or(&mut root, |last| &mut last.nodes);
                        append(nodes, inner);
                    }
                    at += length;
                    continue;
                }
                // Brackets around a word are only that.
                give_up(depth, &mut plain, &mut open, &mut root);
            }
        }
        // A whole character: no mark is part of one.
        let Some(character) = text[at..].chars().next() else {
            break;
        };
        plain.push(character);
        at += character.len_utf8();
    }
    give_up(0, &mut plain, &mut open, &mut root);
    root
}

/// The tree as JSON, in the form that a page has it: a text, or `{ "tag", "nodes" }` with `start` where a list has one.
pub(crate) fn json_of(nodes: &[Node]) -> Value {
    // No text drives this: a tree is as deep as lists and marks nest, and both have their bound.
    nodes
        .iter()
        .map(|node| match node {
            Node::Text(text) => json!(text),
            Node::Element(Element { tag, start, nodes }) => match start {
                Some(start) => json!({ "tag": tag, "nodes": json_of(nodes), "start": start }),
                None => json!({ "tag": tag, "nodes": json_of(nodes) }),
            },
        })
        .collect()
}

/// What the reader makes of a text, as JSON: for the tests that hold it to the page's reader.
#[doc(hidden)]
#[must_use]
pub fn markdown_tree(text: &str) -> Value {
    json_of(&read(text).0)
}
