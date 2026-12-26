//! Whether a value matches a pattern: the second half of `packages/a2ui/src/basic/regex.ts`.
//!
//! A match is worked out for every starting place at once, as sets of places in the value. Nothing is ever tried
//! twice, so the work has a bound. It is counted as the page counts it, because both sides give up at the same step.

use std::collections::HashMap;
use std::rc::Rc;

use crate::regex::{Kind, Part, ENDLESS, MAX_VALUE};

/// Places in the value: place n is before character n, and the last place is after the last character.
///
/// A row of a template may ask for thousands of moves, so each is one pass over the words, in place.
#[derive(Clone)]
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

    fn join(&mut self, other: &Self, join: impl Fn(u64, u64) -> u64) {
        for (word, other) in self.0.iter_mut().zip(&other.0) {
            *word = join(*word, *other);
        }
    }

    /// Keeps those that are in `other` too, or with `wanted` false those that are not.
    fn keep(&mut self, other: &Self, wanted: bool) {
        let flip = if wanted { 0 } else { u64::MAX };
        self.join(other, |a, b| a & (b ^ flip));
    }

    fn add_all(&mut self, other: &Self) {
        self.join(other, |a, b| a | b);
    }

    /// Keeps one place.
    fn only(&mut self, place: usize) {
        for (index, word) in self.0.iter_mut().enumerate() {
            *word &= if index == place / 64 {
                1 << (place % 64)
            } else {
                0
            };
        }
    }

    /// Over one character: each place before one of `before` moves on, and the others are gone.
    ///
    /// By way of `spare`, because a pass from one list to another does several words at once.
    fn over(&mut self, before: &Self, spare: &mut Self) {
        std::mem::swap(self, spare);
        let mut words = self.0.iter_mut();
        if let (Some(word), Some(own), Some(at)) = (words.next(), spare.0.first(), before.0.first())
        {
            *word = (own & at) << 1;
        }
        let pairs = spare.0.iter().zip(&before.0);
        for ((word, (own, at)), (last, at_last)) in words.zip(pairs.clone().skip(1)).zip(pairs) {
            *word = (own & at) << 1 | (last & at_last) >> 63;
        }
    }

    /// Back over one character of `before`.
    fn back_over(&mut self, before: &Self, spare: &mut Self) {
        std::mem::swap(self, spare);
        let next = spare.0.iter().skip(1).chain([&0]);
        let words = self.0.iter_mut().zip(&before.0);
        for (((word, at), own), next) in words.zip(&spare.0).zip(next) {
            *word = (own >> 1 | next << 63) & at;
        }
    }

    /// Becomes the places where exactly one of the two characters around is one of `before`.
    fn borders(&mut self, before: &Self) {
        let mut last = 0;
        for (word, own) in self.0.iter_mut().zip(&before.0) {
            *word = own ^ (own << 1 | last >> 63);
            last = *own;
        }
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
    known: HashMap<&'v [u32], Rc<Places>>,
    /// The same by where the set stands in the pattern: a round of a repeat would else read all of it again.
    met: HashMap<*const u32, Rc<Places>>,
    /// Of no meaning between two moves.
    spare: Places,
    /// What copies were, to be used again.
    free: Vec<Places>,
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
    let mut places = Places::first(characters.len() + 1, words);
    let mut run = Match {
        characters: &characters,
        all: places.clone(),
        known: HashMap::new(),
        met: HashMap::new(),
        spare: Places::none(words),
        free: Vec::new(),
        work,
    };
    run.go(pattern, &mut places, false)?;
    Ok(!places.is_empty())
}

/// `\w`, as it is written.
static WORD: [u32; 2] = ['\\' as u32, 'w' as u32];

impl<'v, W: FnMut(f64) -> Result<(), E>, E> Match<'v, W> {
    /// Makes of `places` those that a part leads to from any of them. With `back`, those it leads from to any of them.
    fn go(&mut self, part: &'v Part, places: &mut Places, back: bool) -> Result<(), E> {
        (self.work)(1.0)?;
        match &part.kind {
            Kind::Empty => {}
            Kind::Start => places.only(0),
            Kind::End => places.only(self.characters.len()),
            Kind::Border { at } => {
                let is_word =
                    |character: char| character == '_' || character.is_ascii_alphanumeric();
                let words = self.before(&WORD, is_word)?;
                self.spare.borders(&words);
                places.keep(&self.spare, *at);
            }
            Kind::Character { written, set } => {
                let before = self.before(written, |character| set.holds(character))?;
                if back {
                    places.back_over(&before, &mut self.spare);
                } else {
                    places.over(&before, &mut self.spare);
                }
            }
            Kind::Choice { branches, .. } => {
                let from = self.copy(places);
                places.0.fill(0);
                for branch in branches {
                    let mut reached = self.copy(&from);
                    self.go(branch, &mut reached, back)?;
                    places.add_all(&reached);
                    self.free.push(reached);
                }
                self.free.push(from);
            }
            Kind::Sequence(items) => {
                for index in 0..items.len() {
                    let index = if back { items.len() - 1 - index } else { index };
                    self.go(&items[index], places, back)?;
                }
            }
            Kind::Lookahead { inside, wanted } => {
                let mut found = self.all.clone();
                self.go(inside, &mut found, true)?;
                places.keep(&found, *wanted);
                self.free.push(found);
            }
            Kind::Repeat { inside, min, max } => self.repeat(inside, *min, *max, places, back)?,
        }
        Ok(())
    }

    fn repeat(
        &mut self,
        inside: &'v Part,
        min: u64,
        max: u64,
        places: &mut Places,
        back: bool,
    ) -> Result<(), E> {
        for _ in 0..min {
            let was = self.copy(places);
            self.go(inside, places, back)?;
            // Once a round changes nothing, no later one does.
            let is_settled = was.0 == places.0;
            self.free.push(was);
            if is_settled {
                break;
            }
        }
        if let (Kind::Character { written, set }, ENDLESS) = (&inside.kind, max) {
            // Any number of one character: steps of 1, 2, 4 and so on, each over characters that all belong to the set.
            let before = self.before(written, |character| set.holds(character))?;
            let mut run = Places::clone(&before);
            let mut step = 1;
            while !run.is_empty() {
                let more = if back {
                    let mut from = places.back(step);
                    from.keep(&run, true);
                    from
                } else {
                    let mut from = places.clone();
                    from.keep(&run, true);
                    from.on(step)
                };
                places.add_all(&more);
                let next = run.back(step);
                run.keep(&next, true);
                step *= 2;
            }
            return Ok(());
        }
        let mut fresh = self.copy(places);
        for _ in min..max {
            if fresh.is_empty() {
                break;
            }
            self.go(inside, &mut fresh, back)?;
            fresh.keep(places, false);
            places.add_all(&fresh);
        }
        self.free.push(fresh);
        Ok(())
    }

    /// A copy in a list that was used before, where there is one.
    fn copy(&mut self, places: &Places) -> Places {
        let Some(mut copy) = self.free.pop() else {
            return places.clone();
        };
        copy.0.copy_from_slice(&places.0);
        copy
    }

    /// The places before the characters of a set.
    fn before(
        &mut self,
        written: &'v [u32],
        holds: impl Fn(char) -> bool,
    ) -> Result<Rc<Places>, E> {
        if let Some(met) = self.met.get(&written.as_ptr()) {
            return Ok(Rc::clone(met));
        }
        let places = if let Some(known) = self.known.get(written) {
            Rc::clone(known)
        } else {
            // To look at a character is a quarter of a move.
            #[allow(clippy::cast_precision_loss)] // there are 4,096 at the most
            (self.work)(self.characters.len() as f64 / 4.0)?;
            let mut places = Places::none(self.all.0.len());
            for (place, character) in self.characters.iter().enumerate() {
                if holds(*character) {
                    places.add(place);
                }
            }
            let places = Rc::new(places);
            self.known.insert(written, Rc::clone(&places));
            places
        };
        self.met.insert(written.as_ptr(), Rc::clone(&places));
        Ok(places)
    }
}
