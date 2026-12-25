//! Whether a page runs a pattern of the `regex` function: the standard's dialect and its safety check
//! (`a2ui_protocol.md`, "The `regex` function").
//!
//! The browser's side is `packages/a2ui/src/basic/regex.ts`, with the same rules and names. The fixture
//! `packages/a2ui/tests/fixtures/regex.json` and upstream's recorded answers hold both to one verdict.
//! With the feature `eval`, `eval/pattern.rs` matches what is read here.

use std::fmt;

use serde_json::Value;

use crate::check::nested_calls;

/// The longest pattern, in code points.
const MAX_PATTERN: usize = 256;
/// The longest value that a page matches, in code points. The estimate is for one of this length.
pub(crate) const MAX_VALUE: u64 = 4096;

const MAX_CHOICES: u64 = 4096;
const MAX_EMPTY_ROUNDS: u64 = 16;
const MAX_SPAN: u64 = 64;
const ENDLESS_CHOICES: u64 = 16;
/// Plain steps are counted in runs of this length.
const PLAIN_RUN: u64 = 16;
const MAX_WORK: u64 = 4 * MAX_VALUE * MAX_VALUE;

/// The upper bound of `*`, `+` and `{n,}`.
pub(crate) const ENDLESS: u64 = u64::MAX;

const LAST: u32 = 0x0010_ffff;
const DIGIT: &[(u32, u32)] = &[(0x30, 0x39)];
const WORD: &[(u32, u32)] = &[(0x30, 0x39), (0x41, 0x5a), (0x5f, 0x5f), (0x61, 0x7a)];
/// WhiteSpace and LineTerminator of ECMA-262.
const SPACE: &[(u32, u32)] = &[
    (0x09, 0x0d),
    (0x20, 0x20),
    (0xa0, 0xa0),
    (0x1680, 0x1680),
    (0x2000, 0x200a),
    (0x2028, 0x2029),
    (0x202f, 0x202f),
    (0x205f, 0x205f),
    (0x3000, 0x3000),
    (0xfeff, 0xfeff),
];
const LINE_ENDS: &[(u32, u32)] = &[(0x0a, 0x0a), (0x0d, 0x0d), (0x2028, 0x2029)];

/// Whether `\s` takes a character, and JavaScript's `trim`.
#[cfg(feature = "eval")]
pub(crate) fn is_space(character: char) -> bool {
    let character = u32::from(character);
    SPACE
        .iter()
        .any(|(first, last)| (*first..=*last).contains(&character))
}

/// Why a page refuses a pattern. [`word`](Self::word) is what its report says too.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
#[non_exhaustive]
pub enum PatternRefusal {
    /// More than 256 code points.
    TooLong,
    /// It does not parse, or uses what the dialect leaves out.
    UnsupportedSyntax,
    /// A repeat of what holds a repeat, of what can match nothing, or of what can match in too many ways.
    NestedQuantifier,
    /// A repeat of a choice where two branches can start with the same character.
    OverlappingAlternation,
    /// Repeats after each other that can take the same characters, or too much going back in all.
    AdjacentOverlap,
}

impl PatternRefusal {
    /// The standard's word for the reason.
    #[must_use]
    pub fn word(self) -> &'static str {
        match self {
            Self::TooLong => "PATTERN_TOO_LONG",
            Self::UnsupportedSyntax => "UNSUPPORTED_SYNTAX",
            Self::NestedQuantifier => "NESTED_QUANTIFIER",
            Self::OverlappingAlternation => "OVERLAPPING_ALTERNATION",
            Self::AdjacentOverlap => "ADJACENT_OVERLAP",
        }
    }
}

impl fmt::Display for PatternRefusal {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        let says = match self {
            Self::TooLong => "it is longer than 256 characters",
            Self::UnsupportedSyntax => "it is not in the dialect of A2UI, which has no back-reference, no lookbehind, no lookahead inside a lookahead, no named group, no \\p and no flag",
            Self::NestedQuantifier => "it repeats a part that holds a repeat or can match nothing",
            Self::OverlappingAlternation => "it repeats a choice where two branches can start with the same character",
            Self::AdjacentOverlap => "two repeats after each other can take the same characters, or it has to go back too often",
        };
        write!(formatter, "{}: {says}", self.word())
    }
}

impl std::error::Error for PatternRefusal {}

/// Holds a pattern of the `regex` function to the standard's dialect and to its safety check.
///
/// A page asks the same before it matches anything. It takes the message with such a pattern, and then
/// the rule or the binding with the call fails.
///
/// ```
/// use forma_a2ui::{check_pattern, PatternRefusal};
///
/// assert_eq!(check_pattern(r"^[a-z]+@[a-z]+\.com$"), Ok(()));
/// assert_eq!(check_pattern("(a+)+$"), Err(PatternRefusal::NestedQuantifier));
/// ```
///
/// # Errors
///
/// Why a page refuses the pattern.
pub fn check_pattern(pattern: &str) -> Result<(), PatternRefusal> {
    parse_pattern(pattern).map(drop)
}

/// Reads a pattern that a page runs.
pub(crate) fn parse_pattern(pattern: &str) -> Result<Part, PatternRefusal> {
    let characters: Vec<u32> = pattern
        .chars()
        .take(MAX_PATTERN + 1)
        .map(u32::from)
        .collect();
    if characters.len() > MAX_PATTERN {
        return Err(PatternRefusal::TooLong);
    }
    let mut parser = Parser {
        rest: &characters,
        looking: false,
        refused: Refused::default(),
    };
    let whole = parser.whole().ok_or(PatternRefusal::UnsupportedSyntax)?;
    let Refused { nested, adjacent } = parser.refused;

    let mut estimate = Estimate::default();
    let cost = whole.cost(&Set::default(), false, &mut estimate);
    // Without "^" it is tried again from every place.
    let starts = if whole.anchored { 1 } else { MAX_VALUE };
    let over = cost.choices > MAX_CHOICES || cost.work.saturating_mul(starts) > MAX_WORK;
    let lone = if whole.repeats == 1 {
        whole.reason
    } else {
        PatternRefusal::AdjacentOverlap
    };
    // In the order in which upstream asks its rules.
    let found = [
        nested.then_some(PatternRefusal::NestedQuantifier),
        (whole.branches > MAX_CHOICES).then_some(PatternRefusal::OverlappingAlternation),
        estimate
            .ambiguous
            .then_some(PatternRefusal::NestedQuantifier),
        estimate.over,
        adjacent.then_some(PatternRefusal::AdjacentOverlap),
        over.then_some(lone),
    ];
    found.into_iter().flatten().next().map_or(Ok(whole), Err)
}

/// The patterns in the `regex` calls of a component that a page refuses, each with its JSON Pointer
/// from the component. The page takes the component, and then the rule with the call never passes.
pub(crate) fn refused_in(component: &Value) -> Vec<(String, PatternRefusal)> {
    let calls = nested_calls(component).into_iter();
    calls
        .filter(|(_, call)| call["@call"] == "regex")
        .filter_map(|(path, call)| {
            let pattern = call.pointer("/args/pattern")?.as_str()?;
            let refusal = check_pattern(pattern).err()?;
            Some((format!("{path}/args/pattern"), refusal))
        })
        .collect()
}

/// Characters, as ranges in order that do not touch.
#[derive(Debug, Clone, Default)]
pub(crate) struct Set(Vec<(u32, u32)>);

impl Set {
    fn of(mut ranges: Vec<(u32, u32)>) -> Self {
        ranges.sort_unstable();
        let mut set: Vec<(u32, u32)> = Vec::with_capacity(ranges.len());
        for (start, end) in ranges {
            match set.last_mut() {
                Some(last) if start <= last.1.saturating_add(1) => last.1 = last.1.max(end),
                _ => set.push((start, end)),
            }
        }
        Self(set)
    }

    /// Every character that is not in `ranges`, which are in order.
    fn except(ranges: &[(u32, u32)]) -> Self {
        let mut set = Vec::with_capacity(ranges.len() + 1);
        let mut from = 0;
        for (start, end) in ranges {
            if *start > from {
                set.push((from, start - 1));
            }
            from = end + 1;
        }
        if from <= LAST {
            set.push((from, LAST));
        }
        Self(set)
    }

    fn is_empty(&self) -> bool {
        self.0.is_empty()
    }

    #[cfg(feature = "eval")]
    pub(crate) fn holds(&self, character: char) -> bool {
        let character = u32::from(character);
        let after = self.0.partition_point(|(first, _)| *first <= character);
        after > 0 && self.0[after - 1].1 >= character
    }

    fn and(&self, other: &Self) -> Self {
        Self::of([self.0.as_slice(), &other.0].concat())
    }

    fn meets(&self, other: &Self) -> bool {
        let (mut a, mut b) = (self.0.iter().peekable(), other.0.iter().peekable());
        while let (Some(one), Some(two)) = (a.peek(), b.peek()) {
            if one.1 < two.0 {
                a.next();
            } else if two.1 < one.0 {
                b.next();
            } else {
                return true;
            }
        }
        false
    }
}

/// The characters of the repeats at one edge of a part.
#[derive(Debug, Clone, Default)]
struct Edge {
    /// Of those without a bound.
    endless: Set,
    /// Of those with a wide one, where they meet what is beside them.
    wide: Set,
}

impl Edge {
    fn and(&self, other: &Self) -> Self {
        Self {
            endless: self.endless.and(&other.endless),
            wide: self.wide.and(&other.wide),
        }
    }
}

/// A part of a pattern, with what the safety check asks about it.
#[derive(Debug)]
pub(crate) struct Part {
    pub(crate) kind: Kind,
    /// The characters it can start with, end with, and take.
    first: Set,
    last: Set,
    all: Set,
    /// It can match without taking a character.
    empty: bool,
    /// It can look ahead before it takes a character.
    looks: bool,
    /// It begins with `^`.
    anchored: bool,
    /// It holds a repeat without a bound.
    endless: bool,
    /// The branches of a choice where two can start with the same character, to the power of the
    /// repeats around it. Otherwise 1.
    branches: u64,
    /// How many repeats stand beside each other in it, and the reason to give if the only one costs too
    /// much.
    repeats: usize,
    reason: PatternRefusal,
    head: Edge,
    tail: Edge,
}

/// What a part matches.
#[derive(Debug)]
#[cfg_attr(not(feature = "eval"), allow(dead_code))] // the safety check asks less than the match does
pub(crate) enum Kind {
    /// Nothing at all: it takes no character and looks at none.
    Empty,
    /// `^` and `$`.
    Start,
    End,
    /// `\b`, or `\B` when it is not `at`.
    Border {
        at: bool,
    },
    /// One character of a set. `written` is the set as it stands in the pattern.
    Character {
        written: Box<[u32]>,
        set: Set,
    },
    Choice {
        branches: Vec<Part>,
        overlap: bool,
    },
    Sequence(Vec<Part>),
    Lookahead {
        inside: Box<Part>,
        /// `(?=`, and not `(?!`.
        wanted: bool,
    },
    Repeat {
        inside: Box<Part>,
        min: u64,
        max: u64,
    },
}

/// The worst that a part can cost an engine that goes back and tries again, by the standard's estimate.
#[derive(Clone, Copy)]
struct Cost {
    work: u64,
    /// The ways to go on from one place.
    ways: u64,
    /// The same, but a repeat without a bound counts as [`ENDLESS_CHOICES`].
    choices: u64,
    /// How many steps, if each leads to one place only.
    plain: Option<u64>,
}

const STEP: Cost = Cost {
    work: 1,
    ways: 1,
    choices: 1,
    plain: Some(1),
};

/// What the parser refuses when it is through.
#[derive(Default)]
struct Refused {
    nested: bool,
    adjacent: bool,
}

/// What the estimate finds on its way.
#[derive(Default)]
struct Estimate {
    /// A repeat goes on in more ways with every round.
    ambiguous: bool,
    /// The first repeat that is too much by itself.
    over: Option<PatternRefusal>,
}

impl Part {
    fn new(kind: Kind) -> Self {
        Self {
            kind,
            first: Set::default(),
            last: Set::default(),
            all: Set::default(),
            empty: true,
            looks: false,
            anchored: false,
            endless: false,
            branches: 1,
            repeats: 0,
            reason: PatternRefusal::AdjacentOverlap,
            head: Edge::default(),
            tail: Edge::default(),
        }
    }

    fn character(set: Set, written: &[u32]) -> Self {
        let kind = Kind::Character {
            written: written.into(),
            set: set.clone(),
        };
        Self {
            first: set.clone(),
            last: set.clone(),
            all: set,
            empty: false,
            ..Self::new(kind)
        }
    }

    fn choice(mut branches: Vec<Self>) -> Self {
        let Some(mut all) = branches.first().map(Self::facts) else {
            return Self::new(Kind::Empty);
        };
        if branches.len() == 1 {
            return branches.remove(0);
        }
        let mut overlap = false;
        for branch in &branches[1..] {
            overlap |= all.first.meets(&branch.first);
            if branch.repeats > all.repeats {
                (all.repeats, all.reason) = (branch.repeats, branch.reason);
            }
            all.first = all.first.and(&branch.first);
            all.last = all.last.and(&branch.last);
            all.empty |= branch.empty;
            all.looks |= branch.looks;
            all.anchored &= branch.anchored;
            all.head = all.head.and(&branch.head);
            all.tail = all.tail.and(&branch.tail);
            all.add(branch);
        }
        if overlap {
            all.branches = all.branches.max(branches.len() as u64);
        }
        all.kind = Kind::Choice { branches, overlap };
        all
    }

    /// `adjacent` becomes true when two repeats after each other can take the same characters.
    fn sequence(mut items: Vec<Self>, adjacent: &mut bool) -> Self {
        let Some(mut all) = items.first().map(Self::facts) else {
            return Self::new(Kind::Empty);
        };
        if items.len() == 1 {
            return items.remove(0);
        }
        for item in &items[1..] {
            let (tail, head) = (&all.tail, &item.head);
            *adjacent |= tail.endless.meets(&head.endless)
                || tail.endless.meets(&head.wide)
                || tail.wide.meets(&head.endless);
            if all.repeats == 0 {
                all.reason = item.reason;
            }
            all.repeats += item.repeats;
            if all.empty {
                all.first = all.first.and(&item.first);
                all.looks |= item.looks;
                all.head = all.head.and(&item.head);
            }
            (all.last, all.tail) = if item.empty {
                (all.last.and(&item.last), all.tail.and(&item.tail))
            } else {
                (item.last.clone(), item.tail.clone())
            };
            all.empty &= item.empty;
            all.add(item);
        }
        all.kind = Kind::Sequence(items);
        all
    }

    fn lookahead(inside: Self, wanted: bool) -> Self {
        Self {
            looks: true,
            endless: inside.endless,
            branches: inside.branches,
            repeats: inside.repeats,
            reason: inside.reason,
            ..Self::new(Kind::Lookahead {
                inside: Box::new(inside),
                wanted,
            })
        }
    }

    /// `nested` becomes true when the inside may not be repeated.
    fn repeat(inside: Self, min: u64, max: u64, nested: &mut bool) -> Self {
        let takes = !inside.first.is_empty();
        *nested |= max > 1
            && (inside.endless
                || if takes {
                    inside.empty
                } else {
                    max > MAX_EMPTY_ROUNDS
                });
        let mut part = Self {
            endless: inside.endless || max == ENDLESS,
            empty: inside.empty || min == 0,
            ..Self::new(Kind::Empty)
        };
        // What is repeated zero times never runs.
        if max > 0 {
            part.first = inside.first.clone();
            part.last = inside.last.clone();
            part.all = inside.all.clone();
            part.looks = inside.looks;
            part.anchored = inside.anchored && min > 0;
            part.branches = power(inside.branches, max);
            (part.repeats, part.reason) = if (min, max) == (1, 1) {
                (inside.repeats, inside.reason)
            } else if inside.branches > 1 {
                (1, PatternRefusal::OverlappingAlternation)
            } else if inside.repeats > 0 {
                (1, PatternRefusal::NestedQuantifier)
            } else {
                (1, PatternRefusal::AdjacentOverlap)
            };
            let edge = |within: &Edge, characters: &Set| {
                if max == ENDLESS {
                    Edge {
                        endless: inside.all.clone(),
                        wide: Set::default(),
                    }
                } else if max.saturating_sub(min) > MAX_SPAN {
                    Edge {
                        endless: Set::default(),
                        wide: characters.clone(),
                    }
                } else {
                    within.clone()
                }
            };
            part.head = edge(&inside.head, &inside.first);
            part.tail = edge(&inside.tail, &inside.last);
        }
        part.kind = Kind::Repeat {
            inside: Box::new(inside),
            min,
            max,
        };
        part
    }

    /// What it says about itself, without what is in it.
    fn facts(&self) -> Self {
        Self {
            kind: Kind::Empty,
            first: self.first.clone(),
            last: self.last.clone(),
            all: self.all.clone(),
            head: self.head.clone(),
            tail: self.tail.clone(),
            ..*self
        }
    }

    /// What holds for two parts whether they stand beside each other or are branches of a choice.
    fn add(&mut self, other: &Self) {
        self.all = self.all.and(&other.all);
        self.endless |= other.endless;
        self.branches = self.branches.max(other.branches);
    }

    /// `follow` is what can come after it, and `ahead` says whether a lookahead can.
    fn cost(&self, follow: &Set, ahead: bool, estimate: &mut Estimate) -> Cost {
        match &self.kind {
            Kind::Empty
            | Kind::Start
            | Kind::End
            | Kind::Border { .. }
            | Kind::Character { .. } => STEP,
            Kind::Choice { branches, overlap } => {
                let empties = branches.iter().filter(|branch| branch.empty).count();
                let sum =
                    *overlap || empties > 1 || (empties > 0 && (ahead || self.first.meets(follow)));
                let mut costs = branches
                    .iter()
                    .map(|branch| branch.cost(follow, ahead, estimate));
                let join = if sum { u64::saturating_add } else { u64::max };
                let first = costs.next().unwrap_or(STEP);
                let all = costs.fold(first, |all, cost| Cost {
                    work: join(all.work, cost.work),
                    ways: join(all.ways, cost.ways),
                    choices: join(all.choices, cost.choices),
                    plain: all.plain.zip(cost.plain).map(|(a, b)| a.saturating_add(b)),
                });
                Cost {
                    plain: all.plain.filter(|_| !sum),
                    ..all
                }
            }
            Kind::Sequence(items) => sequence_cost(items, follow, ahead, estimate),
            // It is left for good, so what is inside multiplies nothing after it.
            Kind::Lookahead { inside, .. } => {
                let Cost { work, choices, .. } = inside.cost(&Set::default(), false, estimate);
                Cost {
                    work,
                    ways: 1,
                    choices: if choices > MAX_CHOICES { choices } else { 1 },
                    plain: None,
                }
            }
            Kind::Repeat { max: 0, .. } => Cost {
                plain: Some(0),
                ..STEP
            },
            Kind::Repeat { inside, min, max } => {
                repeat_cost(inside, *min, *max, follow, ahead, estimate)
            }
        }
    }
}

fn sequence_cost(items: &[Part], follow: &Set, ahead: bool, estimate: &mut Estimate) -> Cost {
    /// Plain steps after a part that goes back.
    fn run_cost(run: u64, ways: u64) -> u64 {
        match run {
            0 => 0,
            run if run < PLAIN_RUN => 1,
            run => ways.saturating_mul(run / PLAIN_RUN),
        }
    }
    // What comes after each item, from the last one on.
    let mut after = Vec::with_capacity(items.len());
    let mut next = (follow.clone(), ahead);
    for item in items.iter().rev() {
        let before = if item.empty {
            (item.first.and(&next.0), item.looks || next.1)
        } else {
            (item.first.clone(), item.looks)
        };
        after.push(std::mem::replace(&mut next, before));
    }
    let mut all = Cost {
        work: 0,
        plain: Some(0),
        ..STEP
    };
    let mut run: u64 = 0;
    for (item, (follow, ahead)) in items.iter().zip(after.iter().rev()) {
        let cost = item.cost(follow, *ahead, estimate);
        all.plain = all.plain.zip(cost.plain).map(|(a, b)| a.saturating_add(b));
        if let Some(plain) = cost.plain {
            run = run.saturating_add(plain);
            continue;
        }
        let here = run_cost(run, all.ways).saturating_add(all.ways.saturating_mul(cost.work));
        run = 0;
        all.work = all.work.saturating_add(here);
        all.ways = all.ways.saturating_mul(cost.ways);
        all.choices = all.choices.saturating_mul(cost.choices);
    }
    all.work = all.work.saturating_add(run_cost(run, all.ways)).max(1);
    all
}

fn repeat_cost(
    item: &Part,
    min: u64,
    max: u64,
    follow: &Set,
    ahead: bool,
    estimate: &mut Estimate,
) -> Cost {
    let inside = if max > 1 {
        item.cost(&item.first.and(follow), ahead || item.looks, estimate)
    } else {
        item.cost(follow, ahead, estimate)
    };
    // It can give back what it took to what follows.
    let gives = ahead || item.all.meets(follow);
    if max == ENDLESS {
        estimate.ambiguous |= inside.ways > 1 || inside.choices > 1;
        return Cost {
            work: MAX_VALUE.saturating_mul(inside.work),
            ways: if gives { MAX_VALUE } else { 1 },
            choices: if gives { ENDLESS_CHOICES } else { 1 },
            plain: None,
        };
    }
    let span = if gives {
        max.saturating_sub(min).saturating_add(1).min(MAX_VALUE)
    } else {
        1
    };
    let rounds = power(inside.ways, max);
    let chosen = power(inside.choices, max);
    let ways = rounds.saturating_mul(span);
    let choices = chosen.saturating_mul(span);
    let times = if inside.ways > 1 {
        rounds
    } else {
        max.min(MAX_VALUE)
    };
    let work = inside.work.saturating_mul(times).max(ways);
    if max > 1 {
        estimate.ambiguous |= chosen > MAX_CHOICES;
        // Its inside was not too much, so it is this repeat that is.
        let own = inside.choices <= MAX_CHOICES && inside.work <= MAX_WORK;
        if own && (choices > MAX_CHOICES || work > MAX_WORK) {
            estimate.over.get_or_insert(if item.branches > 1 {
                PatternRefusal::OverlappingAlternation
            } else {
                PatternRefusal::NestedQuantifier
            });
        }
    }
    Cost {
        work,
        ways,
        choices,
        plain: inside.plain.filter(|_| (min, max) == (1, 1)),
    }
}

/// A base of 1 stays 1, and any other one is past every limit long before the power is that high.
fn power(base: u64, times: u64) -> u64 {
    base.saturating_pow(u32::try_from(times).unwrap_or(u32::MAX))
}

/// What a class holds or a character escape stands for.
enum Escaped {
    One(u32),
    Many(Set),
}

/// Reads ECMA-262's `Pattern` with the `u` flag, without what the dialect leaves out. Every method gives
/// `None` for what does not parse.
struct Parser<'a> {
    rest: &'a [u32],
    looking: bool,
    refused: Refused,
}

/// A group whose `)` has not come, or the pattern itself.
#[derive(Default)]
struct Open {
    /// The branches before the last `|`.
    branches: Vec<Part>,
    /// What the branch after it has so far.
    items: Vec<Part>,
    /// The sign of a lookahead: whether it is `(?=`.
    looks: Option<bool>,
}

impl Parser<'_> {
    fn peek(&self) -> Option<char> {
        self.rest.first().copied().and_then(char::from_u32)
    }

    fn next(&mut self) -> Option<char> {
        let (_, rest) = self.rest.split_first()?;
        let character = self.peek();
        self.rest = rest;
        character
    }

    fn eat(&mut self, character: char) -> bool {
        let found = self.peek() == Some(character);
        if found {
            self.next();
        }
        found
    }

    /// The groups that are open stand in a list and not on the stack. A pattern of 256 characters nests 127 of
    /// them, and it is read where the stack is deepest: in a call, in a template, in a component of a surface.
    fn whole(&mut self) -> Option<Part> {
        let mut around = Vec::new();
        let mut open = Open::default();
        loop {
            let (part, repeats) = match self.peek() {
                None => return around.is_empty().then(|| self.close(open)),
                Some('|') => {
                    self.next();
                    self.end_branch(&mut open);
                    continue;
                }
                Some('(') => {
                    self.next();
                    let looks = self.sign()?;
                    self.looking |= looks.is_some();
                    let group = Open {
                        looks,
                        ..Open::default()
                    };
                    around.push(std::mem::replace(&mut open, group));
                    continue;
                }
                Some(')') => {
                    self.next();
                    let group = std::mem::replace(&mut open, around.pop()?);
                    let looks = group.looks;
                    let inside = self.close(group);
                    match looks {
                        Some(wanted) => {
                            self.looking = false;
                            (Part::lookahead(inside, wanted), false)
                        }
                        None => (inside, true),
                    }
                }
                Some(_) => self.single()?,
            };
            let part = self.repeated(part, repeats)?;
            open.items.push(part);
        }
    }

    fn end_branch(&mut self, open: &mut Open) {
        let items = std::mem::take(&mut open.items);
        let branch = Part::sequence(items, &mut self.refused.adjacent);
        open.branches.push(branch);
    }

    fn close(&mut self, mut open: Open) -> Part {
        self.end_branch(&mut open);
        Part::choice(open.branches)
    }

    /// A part with the quantifier after it. `repeats` says whether one may follow.
    fn repeated(&mut self, item: Part, repeats: bool) -> Option<Part> {
        let (min, max) = match self.peek() {
            Some('*') => (0, ENDLESS),
            Some('+') => (1, ENDLESS),
            Some('?') => (0, 1),
            Some('{') => (0, 0),
            _ => return Some(item),
        };
        if !repeats {
            return None;
        }
        let (min, max) = if self.next() == Some('{') {
            self.counts()?
        } else {
            (min, max)
        };
        self.eat('?');
        Some(Part::repeat(item, min, max, &mut self.refused.nested))
    }

    /// `n}`, `n,}` or `n,m}`.
    fn counts(&mut self) -> Option<(u64, u64)> {
        let min = self.number()?;
        let max = if !self.eat(',') {
            min
        } else if self.peek() == Some('}') {
            ENDLESS
        } else {
            self.number()?
        };
        (self.eat('}') && min <= max).then_some((min, max))
    }

    fn number(&mut self) -> Option<u64> {
        let mut number: Option<u64> = None;
        while let Some(digit) = self.peek().and_then(|character| character.to_digit(10)) {
            self.next();
            let tens = number.unwrap_or(0).saturating_mul(10);
            number = Some(tens.saturating_add(digit.into()).min(ENDLESS - 1));
        }
        number
    }

    /// One part that is no group, and whether a quantifier may follow it.
    fn single(&mut self) -> Option<(Part, bool)> {
        let before = self.rest;
        let set = match self.next()? {
            '^' => {
                let start = Part {
                    anchored: true,
                    ..Part::new(Kind::Start)
                };
                return Some((start, false));
            }
            '$' => return Some((Part::new(Kind::End), false)),
            '\\' if matches!(self.peek(), Some('b' | 'B')) => {
                let at = self.next() == Some('b');
                return Some((Part::new(Kind::Border { at }), false));
            }
            '\\' => match self.escape(false)? {
                Escaped::One(character) => Set(vec![(character, character)]),
                Escaped::Many(set) => set,
            },
            '.' => Set::except(LINE_ENDS),
            '[' => self.class()?,
            '*' | '+' | '?' | '{' | '}' | ']' => return None,
            character => Set(vec![(character.into(), character.into())]),
        };
        let written = before.get(..before.len() - self.rest.len())?;
        Some((Part::character(set, written), true))
    }

    /// What is after `(`: for a lookahead, whether it is `(?=`.
    fn sign(&mut self) -> Option<Option<bool>> {
        if !self.eat('?') {
            return Some(None);
        }
        match self.next()? {
            ':' => Some(None),
            sign @ ('=' | '!') if !self.looking => Some(Some(sign == '=')),
            _ => None,
        }
    }

    /// What is after `[`.
    fn class(&mut self) -> Option<Set> {
        let negated = self.eat('^');
        let mut ranges = Vec::new();
        while !self.eat(']') {
            let from = self.member()?;
            let to = match self.rest {
                [dash, end, ..] if *dash == u32::from('-') && *end != u32::from(']') => {
                    self.next();
                    Some(self.member()?)
                }
                _ => None,
            };
            match (from, to) {
                (Escaped::One(from), Some(Escaped::One(to))) if from <= to => {
                    ranges.push((from, to));
                }
                (Escaped::One(one), None) => ranges.push((one, one)),
                (Escaped::Many(set), None) => ranges.extend(set.0),
                _ => return None,
            }
        }
        let set = Set::of(ranges);
        Some(if negated { Set::except(&set.0) } else { set })
    }

    fn member(&mut self) -> Option<Escaped> {
        match self.next()? {
            '\\' => self.escape(true),
            character => Some(Escaped::One(character.into())),
        }
    }

    /// What is after `\`, but for `\b` and `\B` outside a class.
    fn escape(&mut self, in_class: bool) -> Option<Escaped> {
        let escaped = self.next()?;
        let one = match escaped {
            'd' => return Some(Escaped::Many(Set(DIGIT.to_vec()))),
            'D' => return Some(Escaped::Many(Set::except(DIGIT))),
            'w' => return Some(Escaped::Many(Set(WORD.to_vec()))),
            'W' => return Some(Escaped::Many(Set::except(WORD))),
            's' => return Some(Escaped::Many(Set(SPACE.to_vec()))),
            'S' => return Some(Escaped::Many(Set::except(SPACE))),
            't' => 0x09,
            'n' => 0x0a,
            'v' => 0x0b,
            'f' => 0x0c,
            'r' => 0x0d,
            'b' if in_class => 0x08,
            '0' if !self.peek().is_some_and(|next| next.is_ascii_digit()) => 0,
            'x' => self.hex(2)?,
            'u' if self.eat('{') => self.braced()?,
            'u' => self.four()?,
            '-' if in_class => '-'.into(),
            _ if r"^$\.*+?()[]{}|/".contains(escaped) => escaped.into(),
            _ => return None,
        };
        Some(Escaped::One(one))
    }

    fn hex(&mut self, digits: usize) -> Option<u32> {
        (0..digits).try_fold(0, |number, _| {
            Some(number * 16 + self.next()?.to_digit(16)?)
        })
    }

    /// What is after `\u{`.
    fn braced(&mut self) -> Option<u32> {
        let mut number = self.hex(1)?;
        while !self.eat('}') {
            number = number * 16 + self.hex(1)?;
            if number > LAST {
                return None;
            }
        }
        Some(number)
    }

    /// What is after `\u`. Two halves of one character that stand together are that character.
    fn four(&mut self) -> Option<u32> {
        let one = self.hex(4)?;
        let after = self.rest;
        if (0xd800..0xdc00).contains(&one) && self.eat('\\') && self.eat('u') {
            if let Some(low @ 0xdc00..=0xdfff) = self.hex(4) {
                return Some(0x10000 + ((one - 0xd800) << 10) + (low - 0xdc00));
            }
        }
        self.rest = after;
        Some(one)
    }
}
