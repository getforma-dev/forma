//! A text setting that is read as Markdown: what stands in its place in the view. It follows
//! `packages/a2ui/src/basic/rich-text.ts`, which draws the same on the page.

use forma_ir::MarkupPiece;

use crate::eval::{is_longer, Budget};
use crate::markdown::{self, append, Element, Node};

/// Units of a text that is still read. A longer one is drawn as it was written: `MAX_READ`.
const MAX_READ: usize = 100_000;
/// What an element counts for, in units of text. So one surface has room for 10,000 of them: `ELEMENT`.
const ELEMENT: usize = 1_000;

/// What a server writes in the place of a text.
#[derive(Debug, PartialEq, Eq)]
pub(super) enum Drawn {
    /// One text, in the place and between the markers that the view has for it.
    Text(String),
    /// Elements and texts, as they stand.
    Elements(Vec<Step>),
}

/// One step of the elements: [`MarkupPiece`], with what it borrows.
#[derive(Debug, PartialEq, Eq)]
pub(super) enum Step {
    Open(&'static str, Option<String>),
    Text(String),
    Close,
}

/// Whether it is one text, or nothing: what stands in an element without an element of its own.
fn is_text(nodes: &[Node]) -> bool {
    matches!(nodes, [] | [Node::Text(_)])
}

/// The words of each block on a line of their own, with their emphasis and their code: what stands where HTML takes
/// no block. It goes as deep as lists nest, which is 8.
fn in_line(nodes: Vec<Node>, into: &mut Vec<Node>) {
    for node in nodes {
        match node {
            Node::Element(Element { tag, nodes, .. })
                if !matches!(tag, "em" | "strong" | "code") =>
            {
                // A list is no line: its items are.
                if !into.is_empty() && !matches!(tag, "ul" | "ol") {
                    append(into, [Node::Text("\n".to_owned())]);
                }
                in_line(nodes, into);
            }
            node => append(into, [node]),
        }
    }
}

/// The elements one after the other. It goes as deep as lists and marks nest.
fn steps(nodes: Vec<Node>, into: &mut Vec<Step>) {
    for node in nodes {
        match node {
            Node::Text(text) => into.push(Step::Text(text)),
            Node::Element(Element { tag, start, nodes }) => {
                into.push(Step::Open(tag, start.map(|start| start.to_string())));
                steps(nodes, into);
                into.push(Step::Close);
            }
        }
    }
}

/// The nodes that stand in the place of a text, and how many elements they count for. `phrasing` says that HTML takes
/// no block there.
fn placed(text: &str, phrasing: bool) -> (Vec<Node>, usize) {
    if is_longer(text, MAX_READ) {
        return (vec![Node::Text(text.to_owned())], 0);
    }
    let (blocks, made) = markdown::read(text);
    // A paragraph that is alone and has only words is no element, and neither is any block where HTML takes none.
    let is_words = match blocks.as_slice() {
        [] => true,
        [Node::Element(only)] => only.tag == "p" && is_text(&only.nodes),
        _ => false,
    };
    if phrasing || is_words {
        let mut words = Vec::new();
        in_line(blocks, &mut words);
        // The first element is counted when it is drawn.
        (words, made.saturating_sub(1))
    } else {
        (blocks, made)
    }
}

/// A text as the walker writes one, so that the page reads what stands in the HTML.
fn written(text: &str) -> String {
    text.replace('\0', "\u{fffd}")
}

/// What stands in the place of `text`. `None` when the drawing has asked for more than it may.
pub(super) fn drawn(text: &str, phrasing: bool, budget: &Budget) -> Option<Drawn> {
    let (nodes, counted) = placed(&written(text), phrasing);
    budget.hand_over_units(counted.saturating_mul(ELEMENT))?;
    if is_text(&nodes) {
        let only = nodes.into_iter().next();
        return Some(Drawn::Text(match only {
            Some(Node::Text(text)) => text,
            _ => String::new(),
        }));
    }
    let mut all = Vec::new();
    steps(nodes, &mut all);
    Some(Drawn::Elements(all))
}

/// What a text is in its place, as the tree of a page, and what it counts for with its own length: for the tests that
/// hold this to the Text of the page.
#[doc(hidden)]
#[must_use]
pub fn markdown_drawn(text: &str, phrasing: bool) -> (serde_json::Value, usize) {
    let text = written(text);
    let (nodes, counted) = placed(&text, phrasing);
    (
        markdown::json_of(&nodes),
        crate::eval::units(&text) + counted * ELEMENT,
    )
}

/// The steps as the walker takes them. `starts` holds what they borrow, and is filled here.
pub(super) fn pieces<'s>(
    steps: &'s [Step],
    starts: &'s mut Vec<[(&'static str, &'s str); 1]>,
) -> Vec<MarkupPiece<'s>> {
    starts.extend(steps.iter().filter_map(|step| match step {
        Step::Open(_, Some(start)) => Some([("start", start.as_str())]),
        _ => None,
    }));
    let mut next = starts.iter();
    let all = steps.iter().map(|step| match step {
        Step::Open(tag, start) => MarkupPiece::Open {
            tag,
            // Only an ordered list that begins elsewhere than at 1 has one.
            attributes: match start.as_ref().and_then(|_| next.next()) {
                Some(own) => own,
                None => &[],
            },
        },
        Step::Text(text) => MarkupPiece::Text(text),
        Step::Close => MarkupPiece::Close,
    });
    all.collect()
}
