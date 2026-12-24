//! Whether a value matches a pattern: the second half of `packages/a2ui/src/basic/regex.ts`.
//!
//! A match is worked out for every starting place at once, as sets of places in the value. Nothing is ever tried
//! twice, so the work has a bound. It is counted as the page counts it, because both sides give up at the same step.

use std::collections::HashMap;

use crate::regex::{Kind, Part, ENDLESS, MAX_VALUE};

/// Places in the value: place n is before character n, and the last place is after the last character.
#[derive(Clone, PartialEq, Eq)]
struct Places(Vec<u64>);

impl Places {
    fn none(words: usize) -> Self {
        Self(vec![0; words])
    }

    /// The first `count` places.
    fn first(count: usize, words: usize) -> Self {
        let mut places = Self::none(words);
        for place in 0..count {
            places.add(place);
        }
        places
    }

    fn add(&mut self, place: usize) {
        if let Some(word) = self.0.get_mut(place / 64) {
            *word |= 1 << (place % 64);
        }
    }

    fn is_empty(&self) -> bool {
        self.0.iter().all(|word| *word == 0)
    }

    fn with(mut self, other: &Self, join: impl Fn(u64, u64) -> u64) -> Self {
        for (word, other) in self.0.iter_mut().zip(&other.0) {
            *word = join(*word, *other);
        }
        self
    }

    fn and(self, other: &Self) -> Self {
        self.with(other, |a, b| a & b)
    }

    fn without(self, other: &Self) -> Self {
        self.with(other, |a, b| a & !b)
    }

    fn or(self, other: &Self) -> Self {
        self.with(other, |a, b| a | b)
    }

    /// Each place moved `by` characters on.
    fn on(&self, by: usize) -> Self {
        let (words, bits) = (by / 64, by % 64);
        let word = |index: Option<usize>| index.and_then(|index| self.0.get(index)).copied();
        let moved = (0..self.0.len()).map(|index| {
            let from = index.checked_sub(words);
            let high = word(from).unwrap_or(0) << bits;
            let low = word(from.and_then(|from| from.checked_sub(1))).unwrap_or(0);
            high | if bits == 0 { 0 } else { low >> (64 - bits) }
        });
        Self(moved.collect())
    }

    /// Each place moved `by` characters back. Those before the start are gone.
    fn back(&self, by: usize) -> Self {
        let (words, bits) = (by / 64, by % 64);
        let word = |index: usize| self.0.get(index).copied().unwrap_or(0);
        let moved = (0..self.0.len()).map(|index| {
            let from = index + words;
            let high = if bits == 0 {
                0
            } else {
                word(from + 1) << (64 - bits)
            };
            word(from) >> bits | high
        });
        Self(moved.collect())
    }
}

/// The value a pattern is held against.
struct Match<'v, W> {
    characters: &'v [char],
    all: Places,
    /// The places before the characters of each set, by the set as it is written.
    known: HashMap<&'v [u32], Places>,
    work: W,
}

/// Whether `pattern` is found in `value`. `work` hears of the work before it is done, and may end it.
pub(super) fn matches<E>(
    pattern: &Part,
    value: &str,
    work: impl FnMut(f64) -> Result<(), E>,
) -> Result<bool, E> {
    let most = usize::try_from(MAX_VALUE).unwrap_or(usize::MAX);
    let characters: Vec<char> = value.chars().take(most + 1).collect();
    if characters.len() > most {
        return Ok(false);
    }
    let words = characters.len() / 64 + 1;
    let all = Places::first(characters.len() + 1, words);
    let mut run = Match {
        characters: &characters,
        all: all.clone(),
        known: HashMap::new(),
        work,
    };
    Ok(!run.go(pattern, all, false)?.is_empty())
}

/// `\w`, as it is written.
const WORD: &[u32] = &['\\' as u32, 'w' as u32];

impl<'v, W: FnMut(f64) -> Result<(), E>, E> Match<'v, W> {
    /// The places that a part leads to from any of `from`. With `back`, the places it leads from to any of them.
    fn go(&mut self, part: &'v Part, from: Places, back: bool) -> Result<Places, E> {
        (self.work)(1.0)?;
        match &part.kind {
            Kind::Empty => Ok(from),
            Kind::Start => {
                let mut start = Places::none(from.0.len());
                start.add(0);
                Ok(from.and(&start))
            }
            Kind::End => {
                let mut end = Places::none(from.0.len());
                end.add(self.characters.len());
                Ok(from.and(&end))
            }
            Kind::Border { at } => {
                let is_word =
                    |character: char| character == '_' || character.is_ascii_alphanumeric();
                let words = self.before(WORD, is_word)?;
                let borders = words.on(1).with(words, |a, b| a ^ b);
                Ok(if *at {
                    from.and(&borders)
                } else {
                    from.without(&borders)
                })
            }
            Kind::Character { written, set } => {
                let before = self.before(written, |character| set.holds(character))?;
                Ok(if back {
                    from.back(1).and(before)
                } else {
                    from.and(before).on(1)
                })
            }
            Kind::Choice { branches, .. } => {
                let mut places = Places::none(from.0.len());
                for branch in branches {
                    places = places.or(&self.go(branch, from.clone(), back)?);
                }
                Ok(places)
            }
            Kind::Sequence(items) => {
                let mut places = from;
                for index in 0..items.len() {
                    let index = if back { items.len() - 1 - index } else { index };
                    places = self.go(&items[index], places, back)?;
                }
                Ok(places)
            }
            Kind::Lookahead { inside, wanted } => {
                let found = self.go(inside, self.all.clone(), true)?;
                Ok(if *wanted {
                    from.and(&found)
                } else {
                    from.without(&found)
                })
            }
            Kind::Repeat { inside, min, max } => self.repeat(inside, *min, *max, from, back),
        }
    }

    fn repeat(
        &mut self,
        inside: &'v Part,
        min: u64,
        max: u64,
        from: Places,
        back: bool,
    ) -> Result<Places, E> {
        let mut places = from;
        for _ in 0..min {
            let next = self.go(inside, places.clone(), back)?;
            // Once a round changes nothing, no later one does.
            if next == places {
                break;
            }
            places = next;
        }
        if let (Kind::Character { written, set }, ENDLESS) = (&inside.kind, max) {
            // Any number of one character: steps of 1, 2, 4 and so on, each over characters that all belong to the set.
            let mut run = self
                .before(written, |character| set.holds(character))?
                .clone();
            let mut step = 1;
            while !run.is_empty() {
                let more = if back {
                    places.back(step).and(&run)
                } else {
                    places.clone().and(&run).on(step)
                };
                places = places.or(&more);
                run = run.back(step).and(&run);
                step *= 2;
            }
            return Ok(places);
        }
        let mut fresh = places.clone();
        for _ in min..max {
            if fresh.is_empty() {
                break;
            }
            fresh = self.go(inside, fresh, back)?.without(&places);
            places = places.or(&fresh);
        }
        Ok(places)
    }

    /// The places before the characters of a set.
    fn before(&mut self, written: &'v [u32], holds: impl Fn(char) -> bool) -> Result<&Places, E> {
        if !self.known.contains_key(written) {
            // To look at a character is a quarter of a move.
            #[allow(clippy::cast_precision_loss)] // there are 4,096 at the most
            (self.work)(self.characters.len() as f64 / 4.0)?;
            let mut places = Places::none(self.all.0.len());
            for (place, character) in self.characters.iter().enumerate() {
                if holds(*character) {
                    places.add(place);
                }
            }
            self.known.insert(written, places);
        }
        Ok(&self.known[written])
    }
}
