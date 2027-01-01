//! Components that a caller arranges while it answers a request (FORMA-509).
//!
//! A page is one module, bound before the server listens. An arrangement is
//! made of the same kind of module, also loaded before the server listens,
//! but which component stands where, in what order and how deep is decided
//! for each request. The caller decides it; the walker writes every
//! component exactly as it writes a page, into one output, under one budget.
//!
//! A component names its child positions by slot. Where the walk reaches
//! such a slot it writes no text. It opens a keyed list and asks the caller,
//! who walks one component after another into it. So no value is ever put
//! into finished HTML and looked for again, and no string that came with a
//! request can stand for a child.

use super::{
    emit_added_attrs, push_checked, push_escaped_html, read_tag_with_attrs, read_u16, read_u32,
    walk_range_impl, KeyedRow, RowSource, Seat, WalkCounts, WalkFailure, WalkLimits, WalkMode,
    WalkOutput, WalkState, DEFAULT_MAX_LIST_ITERATIONS, DEFAULT_MAX_OUTPUT_BYTES,
};
use crate::format::{IrError, ListKeyReason, Opcode};
use crate::parser::IrModule;
use crate::slot::{SlotData, SlotValue};
use crate::text::{normalize_text, normalized_chars};
use std::collections::HashMap;
use std::fmt;
use std::rc::Rc;

/// The marker pair of a child position. Adoption finds a list by its kind
/// and its place, never by its number, so one number serves every position.
const LIST_START: &str = "<!--f:l0-->";
const LIST_END: &str = "<!--/f:l0-->";

/// What one arrangement may spend, all of its components together.
///
/// Each number is a total over the whole walk, and never a budget for each
/// component. Passing one ends the walk with an error, and nothing that was
/// written is returned. Depth has no setting: an arrangement nests as deep as
/// a page may and no deeper, 64 levels, where a component inside another is
/// one level and so is each conditional and each list of a component's own
/// markup that the walk is inside ([`IrError::RecursionLimitExceeded`]).
///
/// ```
/// let mut limits = forma_ir::ArrangementLimits::default();
/// limits.max_output_bytes = 2 * 1024 * 1024;
/// assert_eq!(limits.max_nodes, 100_000);
/// ```
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
#[non_exhaustive]
pub struct ArrangementLimits {
    /// Bytes of HTML ([`IrError::OutputLimitExceeded`]). 8 MiB unless set.
    pub max_output_bytes: usize,
    /// Elements and text nodes ([`IrError::NodeLimitExceeded`]). 100,000
    /// unless set.
    pub max_nodes: usize,
    /// Child positions that the walk reaches, the outermost one included
    /// ([`IrError::ChildPositionLimitExceeded`]). 50,000 unless set.
    pub max_child_positions: usize,
    /// Rows: each component placed in a child position, and each row of a
    /// list in a component's own markup ([`IrError::ListBudgetExceeded`]).
    /// 50,000 unless set.
    pub max_list_iterations: usize,
}

impl Default for ArrangementLimits {
    fn default() -> Self {
        ArrangementLimits {
            max_output_bytes: DEFAULT_MAX_OUTPUT_BYTES,
            max_nodes: 100_000,
            max_child_positions: 50_000,
            max_list_iterations: DEFAULT_MAX_LIST_ITERATIONS,
        }
    }
}

/// One component at one place of an arrangement: its module, its values, and
/// what the caller adds to it.
///
/// The module must render exactly one element. That element is the row of
/// the child position the component stands in, and carries `key` as
/// `data-forma-key`, written as a keyed list writes it.
#[derive(Debug)]
#[non_exhaustive]
pub struct Component<'a> {
    /// The compiled component.
    pub module: &'a IrModule,
    /// Its values for this place. The walk takes them, so nothing is copied.
    pub slots: SlotData,
    /// What tells this row from the others of its child position. Two
    /// components of one position with the same key are refused.
    pub key: &'a str,
    /// Attributes for the component's root element, written after its static
    /// ones and its key, and before those that it binds to a value. Each goes
    /// through the walker's attribute writer: a name that is no attribute
    /// name, an event handler and a dangerous address are left out. An empty
    /// value writes the bare name. A name that the element has already is
    /// written a second time, and a browser keeps the first.
    pub attributes: &'a [(&'a str, &'a str)],
    /// The slots that are child positions. Where the module writes one of
    /// them as text, the walk asks the caller instead ([`text_slots`] finds
    /// them by name). Whatever such a slot holds is handed to the caller and
    /// never written as text. An attribute that the module binds to the same
    /// slot still gets the value.
    pub child_slots: &'a [u16],
    /// A mark and attributes for the element that carries it: the first
    /// element of the component's own markup with a static attribute of that
    /// name, which may be its root. They are written as `attributes` are, and
    /// after them. A component that has no such element gets none of them.
    pub marked: Option<(&'a str, &'a [(&'a str, &'a str)])>,
    /// Whether an empty text has U+200B in its place, as on a page. `true`
    /// unless set. Adoption needs a text node there, but the character makes
    /// a line of its own, and CSS no longer finds the element `:empty`.
    /// Without it nothing stands between the two markers, and the script that
    /// hands the tree to adoption puts a text node there first.
    pub holds_empty_texts: bool,
    /// Slots whose text the caller has read into elements, each with what
    /// stands there. Where the module writes one of them as text, the walk
    /// writes these [`MarkupPiece`]s and no marker: the page takes them over as
    /// elements and texts that it describes one by one. Whatever the slot
    /// holds is not written. An attribute that the module binds to the same
    /// slot still gets the value.
    pub written: &'a [(u16, &'a [MarkupPiece<'a>])],
}

/// One step of what a caller writes in the place of a text
/// ([`Component::written`]).
///
/// The caller decides what nests in what, and HTML has rules for that: a
/// list in a paragraph ends the paragraph. The walker holds the rest. Every
/// element is one of [`MarkupPiece::ELEMENTS`] and is closed again, every
/// attribute goes through the attribute writer, and every text is escaped as
/// every other text.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
#[non_exhaustive]
pub enum MarkupPiece<'a> {
    /// An element begins.
    Open {
        /// One of [`MarkupPiece::ELEMENTS`].
        tag: &'a str,
        /// Written as [`Component::attributes`] are.
        attributes: &'a [(&'a str, &'a str)],
    },
    /// A text. An empty one writes nothing.
    Text(&'a str),
    /// The element that was opened last ends.
    Close,
}

impl MarkupPiece<'_> {
    /// The elements that may stand in the place of a text: what a text is
    /// made of when it is read as Markdown. The parser reads the content of
    /// each as markup, none of them is void, and none runs a script or loads
    /// anything.
    pub const ELEMENTS: &'static [&'static str] = &[
        "p", "h1", "h2", "h3", "h4", "h5", "h6", "ul", "ol", "li", "pre", "code", "em", "strong",
    ];
}

impl<'a> Component<'a> {
    /// A component with no child position and nothing added.
    pub fn new(module: &'a IrModule, slots: SlotData, key: &'a str) -> Self {
        Component {
            module,
            slots,
            key,
            attributes: &[],
            child_slots: &[],
            marked: None,
            holds_empty_texts: true,
            written: &[],
        }
    }
}

/// A child position that the walk has reached.
#[derive(Debug, Clone, Copy)]
#[non_exhaustive]
pub struct ChildPosition<'a> {
    /// The slot that the component named as a child position.
    pub slot_id: u16,
    /// What the slot holds here. The walker gives it no meaning, so a caller
    /// may put there whatever tells its positions apart: in a row of a
    /// component's own list, the row's field.
    pub value: &'a SlotValue,
}

/// The module of a component that a caller placed: the caller's part of its
/// walk.
struct Placed<'a> {
    child_slots: &'a [u16],
    attributes: &'a [(&'a str, &'a str)],
    /// Taken when the marked element has been written.
    marked: Option<(&'a str, &'a [(&'a str, &'a str)])>,
    holds_empty_texts: bool,
    written: &'a [(u16, &'a [MarkupPiece<'a>])],
    fill: &'a mut dyn FnMut(ChildPosition<'_>, &mut Children<'_>) -> Result<(), IrError>,
}

impl Seat for Placed<'_> {
    const NAMES_ISLANDS: bool = true;
    const EXPECTS_VALUES: bool = false;

    fn count_node(state: &mut WalkState) -> Result<(), IrError> {
        if state.nodes >= state.max_nodes {
            return Err(IrError::NodeLimitExceeded {
                max: state.max_nodes,
            });
        }
        state.nodes += 1;
        Ok(())
    }

    fn is_child_position(&self, slot_id: u16) -> bool {
        self.child_slots.contains(&slot_id)
    }

    fn holds_empty_texts(&self) -> bool {
        self.holds_empty_texts
    }

    /// The walk has reached a slot whose text the caller has read into
    /// elements: write them, each element and each text as one node.
    fn write_pieces(
        &mut self,
        slot_id: u16,
        out: &mut String,
        state: &mut WalkState,
    ) -> Result<bool, IrError> {
        let Some((_, pieces)) = self.written.iter().find(|(slot, _)| *slot == slot_id) else {
            return Ok(false);
        };
        // Where the parser reads text and not markup an element would be
        // shown as its tags, and a bound select or an open option would take
        // it for its own.
        if state.text_only.is_some()
            || state.select.is_some()
            || state.option_by_text.is_some()
            || state.pending_island.is_some()
        {
            return Err(IrError::InvalidChildPosition { slot_id });
        }
        state.note_row_level_content();
        let limit = state.max_output_bytes;
        let mut open: Vec<&str> = Vec::new();
        // A line feed right after `<pre>` is dropped by the parser, so one
        // that is meant is written twice, as for a page.
        let mut after_pre = false;
        for piece in *pieces {
            match *piece {
                MarkupPiece::Open { tag, attributes } => {
                    if !MarkupPiece::ELEMENTS.contains(&tag) {
                        return Err(IrError::InvalidName(tag.to_string()));
                    }
                    Self::count_node(state)?;
                    push_checked(out, "<", limit)?;
                    push_checked(out, tag, limit)?;
                    emit_added_attrs(out, tag, attributes, limit)?;
                    push_checked(out, ">", limit)?;
                    open.push(tag);
                    after_pre = tag == "pre";
                }
                MarkupPiece::Text(text) => {
                    if text.is_empty() {
                        continue;
                    }
                    Self::count_node(state)?;
                    if after_pre && normalized_chars(text).next() == Some('\n') {
                        push_checked(out, "\n", limit)?;
                    }
                    push_escaped_html(out, text, limit)?;
                    after_pre = false;
                }
                MarkupPiece::Close => {
                    let Some(tag) = open.pop() else {
                        return Err(IrError::InvalidChildPosition { slot_id });
                    };
                    push_checked(out, "</", limit)?;
                    push_checked(out, tag, limit)?;
                    push_checked(out, ">", limit)?;
                    after_pre = false;
                }
            }
        }
        if open.is_empty() {
            Ok(true)
        } else {
            Err(IrError::InvalidChildPosition { slot_id })
        }
    }

    /// The walk has reached a slot that the component named as a child
    /// position: open a keyed list there and let the caller fill it.
    fn fill_position(
        &mut self,
        slot_id: u16,
        value: &SlotValue,
        out: &mut String,
        state: &mut WalkState,
        depth: usize,
    ) -> Result<(), IrError> {
        // Where the parser reads text and not markup, a marker would be shown
        // and an element lost. A bound select takes the options that follow
        // for its own, and an open option its text, also where a select
        // inside the option has taken the place of the bound one. An island
        // that waits for its element would give its identity to a child's
        // root.
        if state.text_only.is_some()
            || state.select.is_some()
            || state.option_by_text.is_some()
            || state.pending_island.is_some()
        {
            return Err(IrError::InvalidChildPosition { slot_id });
        }
        if state.child_positions >= state.max_child_positions {
            return Err(IrError::ChildPositionLimitExceeded {
                max: state.max_child_positions,
            });
        }
        state.child_positions += 1;
        // At a keyed row's own level a list is a range beside the row's root.
        state.note_row_level_content();

        let mut children = Children::open(out, state, depth)?;
        let filled = (self.fill)(ChildPosition { slot_id, value }, &mut children);
        children.close(filled)
    }

    /// To the root of the component, and to the first element of its own
    /// markup that carries the caller's mark.
    fn add_attrs(
        &mut self,
        out: &mut String,
        tag: &str,
        attrs: &[(&str, &str)],
        child_root: bool,
        limit: usize,
    ) -> Result<(), IrError> {
        if child_root {
            emit_added_attrs(out, tag, self.attributes, limit)?;
        }
        if let Some((mark, added)) = self.marked {
            if attrs.iter().any(|(key, _)| *key == mark) {
                self.marked = None;
                emit_added_attrs(out, tag, added, limit)?;
            }
        }
        Ok(())
    }
}

/// An open child position: the caller walks its components into it, in
/// order.
pub struct Children<'w> {
    out: &'w mut String,
    state: &'w mut WalkState,
    /// The depth of the range the position stands in.
    depth: usize,
    /// The keyed rows that were open when the position was reached.
    open_rows: usize,
    /// The keys of this position so far, each with the row that has it.
    seen: HashMap<Rc<str>, usize>,
}

impl fmt::Debug for Children<'_> {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("Children")
            .field("components", &self.seen.len())
            .finish_non_exhaustive()
    }
}

impl<'w> Children<'w> {
    fn open(out: &'w mut String, state: &'w mut WalkState, depth: usize) -> Result<Self, IrError> {
        push_checked(out, LIST_START, state.max_output_bytes)?;
        let open_rows = state.keyed_rows.len();
        Ok(Children {
            out,
            state,
            depth,
            open_rows,
            seen: HashMap::new(),
        })
    }

    /// End the position, with what the caller's function returned.
    fn close(mut self, filled: Result<(), IrError>) -> Result<(), IrError> {
        if let Err(error) = filled {
            self.state.refused.get_or_insert(error);
        }
        self.standing()?;
        push_checked(self.out, LIST_END, self.state.max_output_bytes)
    }

    /// The first refusal of the arrangement, if there is one.
    ///
    /// A component that has ended has taken its row away, whether it was
    /// written or refused. A row too many is one that a panic went through and
    /// a caller caught: half of a component stands in the output.
    fn standing(&mut self) -> Result<(), IrError> {
        if self.state.keyed_rows.len() != self.open_rows {
            self.state.refused.get_or_insert_with(|| IrError::Panicked {
                message: "inside a component, and the caller caught it".to_string(),
            });
        }
        match &self.state.refused {
            Some(refused) => Err(refused.clone()),
            None => Ok(()),
        }
    }

    /// Walk one component as the next row of this position.
    ///
    /// `fill` is called for each child position the walk reaches inside the
    /// component, with the position and its own [`Children`]. It may place
    /// any number of components there, and each of them may have positions
    /// again.
    ///
    /// An error ends the whole arrangement: [`walk_children`] returns it
    /// even when the caller drops it here, and every later call returns it
    /// again without writing. A panic that the caller catches around this
    /// call ends it too, as [`IrError::Panicked`].
    pub fn component(
        &mut self,
        component: Component<'_>,
        fill: &mut dyn FnMut(ChildPosition<'_>, &mut Children<'_>) -> Result<(), IrError>,
    ) -> Result<(), IrError> {
        self.standing()?;
        let walked = self.place(component, fill);
        if let Err(error) = &walked {
            self.state.refused.get_or_insert_with(|| error.clone());
        }
        walked
    }

    fn place(
        &mut self,
        component: Component<'_>,
        fill: &mut dyn FnMut(ChildPosition<'_>, &mut Children<'_>) -> Result<(), IrError>,
    ) -> Result<(), IrError> {
        let Component {
            module,
            mut slots,
            key,
            attributes,
            child_slots,
            marked,
            holds_empty_texts,
            written,
        } = component;
        let state = &mut *self.state;
        let limit = state.max_output_bytes;
        let ordinal = self.seen.len();
        let refuse = |reason| IrError::InvalidChild {
            row: ordinal,
            reason: Box::new(reason),
        };

        // A component in a child position is a row of a keyed list, and
        // counts as one, with the rows of every list inside the components.
        if state.list_iterations >= state.max_list_iterations {
            return Err(IrError::ListBudgetExceeded {
                max: state.max_list_iterations,
            });
        }
        state.list_iterations += 1;

        // The key as a keyed LIST writes a string key: under value rule 1,
        // admitted only if it fits in what is left of the output, and once in
        // its position. The attribute is the walker's to write, once.
        let remaining = limit.saturating_sub(self.out.len());
        let mut bytes = 0_usize;
        if normalized_chars(key).any(|ch| {
            bytes += ch.len_utf8();
            bytes > remaining
        }) {
            return Err(IrError::OutputLimitExceeded { limit });
        }
        let added = marked.map_or(&[][..], |(_, added)| added);
        if attributes
            .iter()
            .chain(added)
            .any(|(name, _)| name.eq_ignore_ascii_case("data-forma-key"))
        {
            return Err(refuse(ListKeyReason::AuthoredKey));
        }
        let key: Rc<str> = normalize_text(key).into();
        if let Some(&first_row) = self.seen.get(&key) {
            return Err(refuse(ListKeyReason::Duplicate { first_row }));
        }
        self.seen.insert(Rc::clone(&key), ordinal);

        // The row guard of a keyed LIST holds the component to one balanced
        // root element, and hands that element the key.
        state.keyed_rows.push(KeyedRow {
            source: RowSource::Child,
            ordinal,
            key: Some(key),
            entry_depth: state.element_depth,
            roots: 0,
            stray_content: false,
            envelope: None,
        });
        // The component's module starts its own count of nested lists. At
        // depth 0 a slot write is not journalled, which is right: `slots`
        // belongs to this walk alone and ends with it.
        let list_depth = std::mem::replace(&mut state.list_depth, 0);
        let islands = (state.islands.len(), state.island_path.len());
        slots.apply_module_constants(module);
        let mut placed = Placed {
            child_slots,
            attributes,
            marked,
            holds_empty_texts,
            written,
            fill,
        };
        let ops = &module.opcodes;
        let walked = walk_range_impl(
            module,
            &mut slots,
            ops,
            0,
            WalkMode::Range { end: ops.len() },
            self.out,
            state,
            self.depth + 1,
            &mut placed,
        );
        state.list_depth = list_depth;
        let row = state.keyed_rows.pop();
        // A failure keeps the names of the islands that were open, here and
        // in the components around this one, for its report.
        walked?;
        state.islands.truncate(islands.0);
        state.island_path.truncate(islands.1);

        if let Some(row) = row {
            if state.element_depth != row.entry_depth {
                return Err(row.refuse(ListKeyReason::UnbalancedRow));
            }
            if row.roots != 1 || row.stray_content || row.envelope.is_some() {
                return Err(row.refuse(ListKeyReason::RowShape {
                    roots: row.roots,
                    stray_content: row.stray_content || row.envelope.is_some(),
                }));
            }
        }
        Ok(())
    }
}

/// The name a failure gives an island: its component, or its number when
/// the module does not name it.
pub(super) fn island_name(module: &IrModule, id: u16) -> String {
    module
        .island_entry(id)
        .and_then(|entry| module.strings.get(entry.name_str_idx).ok())
        .map_or_else(|| format!("island {id}"), str::to_string)
}

/// Walk components that the caller arranges, and return their HTML.
///
/// The result is one child position: the list markers, and between them a
/// row for each component that `fill` walks into its [`Children`]. Each row
/// is the component's one element with its `data-forma-key`, and holds its
/// own child positions in the same form, so strict adoption takes the whole
/// tree over as one tree of keyed lists.
///
/// The limits hold for the whole arrangement. Any error, from the walker or
/// from the caller, ends it: the HTML written so far is dropped, and the
/// failure says how far the walk had got. A panic inside the walk or inside
/// `fill` is caught and returned as [`IrError::Panicked`], while the
/// application unwinds on panic. The island state is one envelope for all
/// components, numbered in the order of the walk.
///
/// ```
/// use forma_ir::{walk_children, ArrangementLimits, Component, IrModule, SlotData, SlotValue};
///
/// # fn main() -> Result<(), Box<dyn std::error::Error>> {
/// // Two compiled components: `<div class="card">{props.child}</div>` and
/// // `<span class="label">{() => props.text}</span>`.
/// let fixtures = concat!(env!("CARGO_MANIFEST_DIR"), "/tests/fixtures/request-time-tree");
/// let card = IrModule::parse(&std::fs::read(format!("{fixtures}/card.ir"))?)?;
/// let label = IrModule::parse(&std::fs::read(format!("{fixtures}/label.ir"))?)?;
/// // Known before the server listens: which slot of the card is its child position.
/// let child = [card.slot_id_by_name("child").ok_or("the card has a child")?];
/// let text = label.slot_id_by_name("text").ok_or("the label has a text")?;
///
/// // For each request: which components stand where, and their values.
/// let output = walk_children(ArrangementLimits::default(), |root| {
///     let mut outer = Component::new(&card, SlotData::new_from_defaults(&card.slots), "card:1");
///     outer.child_slots = &child;
///     outer.attributes = &[("data-id", "1")];
///     root.component(outer, &mut |_position, children| {
///         for (key, words) in [("label:a", "one"), ("label:b", "<two>")] {
///             let mut slots = SlotData::new_from_defaults(&label.slots);
///             slots.set(text, SlotValue::Text(words.to_string()));
///             children.component(Component::new(&label, slots, key), &mut |_, _| Ok(()))?;
///         }
///         Ok(())
///     })
/// })?;
///
/// assert_eq!(
///     output.html,
///     concat!(
///         r#"<!--f:l0--><div class="card" data-forma-key="card:1" data-id="1"><!--f:l0-->"#,
///         r#"<span class="label" data-forma-key="label:a"><!--f:t0-->one<!--/f:t0--></span>"#,
///         r#"<span class="label" data-forma-key="label:b"><!--f:t0-->&lt;two&gt;<!--/f:t0--></span>"#,
///         r#"<!--/f:l0--></div><!--/f:l0-->"#,
///     )
/// );
/// # Ok(())
/// # }
/// ```
pub fn walk_children(
    limits: ArrangementLimits,
    fill: impl FnOnce(&mut Children<'_>) -> Result<(), IrError>,
) -> Result<WalkOutput, WalkFailure> {
    let mut out = String::new();
    let mut state = WalkState::new(WalkLimits {
        max_output_bytes: limits.max_output_bytes,
        max_list_iterations: limits.max_list_iterations,
    });
    state.max_nodes = limits.max_nodes;
    state.max_child_positions = limits.max_child_positions;
    #[cfg(any(test, feature = "__fault-injection"))]
    {
        state.fault_armed = true;
    }

    // The closure only borrows, as in `walk_to_html_counted`: after an unwind
    // the state and the output still say how far the walk had got.
    let walked = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
        if state.max_child_positions == 0 {
            return Err(IrError::ChildPositionLimitExceeded { max: 0 });
        }
        state.child_positions = 1;
        let mut children = Children::open(&mut out, &mut state, 0)?;
        let filled = fill(&mut children);
        children.close(filled)
    }));
    let counts = WalkCounts {
        nodes: state.nodes,
        bytes: out.len(),
        list_iterations: state.list_iterations,
    };
    let error = match walked {
        Ok(Ok(())) => match state.island_state.finish() {
            Ok(island_state) => {
                return Ok(WalkOutput {
                    html: out,
                    island_state,
                    counts,
                })
            }
            Err(error) => error,
        },
        Ok(Err(error)) => error,
        Err(payload) => IrError::Panicked {
            message: super::panic_message(payload.as_ref()),
        },
    };
    Err(WalkFailure {
        error,
        component_path: state.island_path,
        counts,
    })
}

/// One place where a module writes a slot as text.
#[derive(Debug, Clone, PartialEq, Eq)]
#[non_exhaustive]
pub struct TextSlot<'m> {
    /// The slot that is written. To make the place a child position, name it
    /// in [`Component::child_slots`].
    pub slot_id: u16,
    /// Where its value comes from: the name of a declared slot, then the
    /// field read from each object on the way. A row of a list has the path
    /// of its list, so the `child` of each row of `tabs` is `["tabs",
    /// "child"]`. Empty where the module chooses between two values.
    pub source: Vec<&'m str>,
    /// The elements that are open around the place, outermost first, as the
    /// module spells them.
    pub ancestors: Vec<&'m str>,
}

/// Every place where `module` writes a slot as text, in the order of its
/// markup, whichever way its conditionals go.
///
/// It reads the module and walks nothing, so it belongs before the server
/// listens: to find the slots of a component's child positions by the names
/// its source gave them, and to see that none of them stands inside an
/// element in which a browser would not leave a child where it was written.
///
/// ```
/// use forma_ir::{text_slots, IrModule};
///
/// # fn main() -> Result<(), Box<dyn std::error::Error>> {
/// // `<div class="card">{props.child}</div>`
/// let path = concat!(env!("CARGO_MANIFEST_DIR"), "/tests/fixtures/request-time-tree/card.ir");
/// let card = IrModule::parse(&std::fs::read(path)?)?;
/// let places = text_slots(&card)?;
/// assert_eq!(places.len(), 1);
/// assert_eq!(places[0].source, ["child"]);
/// assert_eq!(places[0].ancestors, ["div"]);
/// assert_eq!(Some(places[0].slot_id), card.slot_id_by_name("child"));
/// # Ok(())
/// # }
/// ```
pub fn text_slots(module: &IrModule) -> Result<Vec<TextSlot<'_>>, IrError> {
    Ok(read_markup(module)?.0)
}

/// One element of a module's own markup, as the module spells it.
#[derive(Debug, Clone, PartialEq, Eq)]
#[non_exhaustive]
pub struct MarkupElement<'m> {
    /// Its name.
    pub tag: &'m str,
    /// Its static attributes with their values, in order.
    pub attributes: Vec<(&'m str, &'m str)>,
    /// The attributes that it binds to a value, each with the slot that it
    /// reads.
    pub bound: Vec<(&'m str, u16)>,
}

/// Every element of `module`'s own markup, in the order of the markup,
/// whichever way its conditionals go. The first one is its root.
///
/// It reads the module and walks nothing, so it belongs before the server
/// listens: a caller that adds attributes to a component's root, or to the
/// element with a mark ([`Component::marked`]), learns here what that
/// element is and what the module itself says on it.
///
/// ```
/// use forma_ir::{elements, IrModule};
///
/// # fn main() -> Result<(), Box<dyn std::error::Error>> {
/// // `<label class="field"><span>…</span><input data-control="" value={() => props.value} /></label>`
/// let path = concat!(env!("CARGO_MANIFEST_DIR"), "/tests/fixtures/request-time-tree/field.ir");
/// let field = IrModule::parse(&std::fs::read(path)?)?;
/// let all = elements(&field)?;
/// assert_eq!(all[0].tag, "label");
/// let control = all.iter().find(|each| each.attributes.iter().any(|(name, _)| *name == "data-control"));
/// let control = control.ok_or("the field marks its control")?;
/// assert_eq!(control.tag, "input");
/// assert_eq!(control.bound, [("value", field.slot_id_by_name("value").ok_or("a value")?)]);
/// # Ok(())
/// # }
/// ```
pub fn elements(module: &IrModule) -> Result<Vec<MarkupElement<'_>>, IrError> {
    Ok(read_markup(module)?.1)
}

/// The places that write a slot as text, and the elements, of one module.
fn read_markup(module: &IrModule) -> Result<(Vec<TextSlot<'_>>, Vec<MarkupElement<'_>>), IrError> {
    let strings = &module.strings;
    let ops = module.opcodes.as_slice();
    // Where the value of each slot comes from, as far as the module says.
    let mut sources: HashMap<u16, Vec<&str>> = HashMap::new();
    for entry in module.slots.entries() {
        sources.insert(entry.slot_id, vec![strings.get(entry.name_str_idx)?]);
    }
    let mut ancestors: Vec<&str> = Vec::new();
    let mut places = Vec::new();
    let mut all: Vec<MarkupElement<'_>> = Vec::new();
    // Whether the start tag of the last element is still open: a bound
    // attribute belongs to it only then, as in the walk.
    let mut in_tag = false;
    let mut pos = 0;
    while pos < ops.len() {
        let opcode = Opcode::from_byte(ops[pos])?;
        pos += 1;
        let was_in_tag = std::mem::replace(&mut in_tag, false);
        // The operands of each opcode, as `walk_range_impl` reads them. A
        // conditional and a list are read straight through: their bodies
        // follow their headers.
        match opcode {
            Opcode::OpenTag | Opcode::VoidTag => {
                let (tag, attributes, after) = read_tag_with_attrs(ops, pos, strings)?;
                let tag = strings.get(tag)?;
                if opcode == Opcode::OpenTag {
                    ancestors.push(tag);
                }
                all.push(MarkupElement {
                    tag,
                    attributes,
                    bound: Vec::new(),
                });
                in_tag = true;
                pos = after;
            }
            Opcode::CloseTag => {
                read_u32(ops, pos)?;
                ancestors.pop();
                pos += 4;
            }
            Opcode::Text => {
                read_u32(ops, pos)?;
                pos += 4;
            }
            Opcode::DynText => {
                let slot_id = read_u16(ops, pos)?;
                read_u16(ops, pos + 2)?;
                pos += 4;
                places.push(TextSlot {
                    slot_id,
                    source: sources.get(&slot_id).cloned().unwrap_or_default(),
                    ancestors: ancestors.clone(),
                });
            }
            Opcode::DynAttr => {
                let name = strings.get(read_u32(ops, pos)?)?;
                let slot_id = read_u16(ops, pos + 4)?;
                pos += 6;
                if let (true, Some(element)) = (was_in_tag, all.last_mut()) {
                    element.bound.push((name, slot_id));
                    in_tag = true;
                }
            }
            Opcode::ShowIf => {
                read_u32(ops, pos + 6)?;
                pos += 10;
            }
            Opcode::ShowElse => {}
            Opcode::List => {
                let list = read_u16(ops, pos)?;
                let item = read_u16(ops, pos + 2)?;
                read_u32(ops, pos + 4)?;
                pos += 8;
                match sources.get(&list).cloned() {
                    Some(source) => sources.insert(item, source),
                    None => sources.remove(&item),
                };
            }
            Opcode::IslandStart | Opcode::IslandEnd => {
                read_u16(ops, pos)?;
                pos += 2;
            }
            Opcode::Prop => {
                let object = read_u16(ops, pos)?;
                let field = strings.get(read_u32(ops, pos + 2)?)?;
                let target = read_u16(ops, pos + 6)?;
                pos += 8;
                match sources.get(&object).filter(|source| !source.is_empty()) {
                    Some(source) => {
                        let mut source = source.clone();
                        source.push(field);
                        sources.insert(target, source);
                    }
                    None => {
                        sources.remove(&target);
                    }
                }
            }
            Opcode::Coalesce => {
                let destination = read_u16(ops, pos + 4)?;
                pos += 6;
                sources.remove(&destination);
            }
        }
    }
    Ok((places, all))
}
