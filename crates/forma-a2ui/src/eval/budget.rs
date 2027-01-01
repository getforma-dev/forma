//! How much work one drawing of a surface may ask for (docs/design/agent-ui/SSR.md, section 3), and one binding in it.

use std::cell::{Cell, RefCell};
use std::collections::HashMap;
use std::rc::Rc;

use super::{Failure, Outcome, Unresolved, MAX_NESTING, MAX_OUTPUT, MAX_PARTS, MAX_TEMPLATE};
use crate::regex::Part;

/// Units of the texts that functions work on, and of those that settings hand to views.
const MAX_CHARACTERS: usize = 10_000_000;
/// JSON values that are resolved, brought to a type or judged as a rule.
const MAX_VALUES: f64 = 1_000_000.0;
/// Rows that the lists in the settings hold.
const MAX_ROWS: usize = 10_000;
/// How many patterns are kept, and how many values it counts for to read one.
const MAX_KEPT: usize = 100;
const MAKING: f64 = 50.0;
/// Values in one step of work on a pattern.
const STEP: f64 = 10.0;

/// What one drawing of a surface may still spend: 10,000,000 characters that functions work on, as many that are handed
/// to views or that calls make on the way there, 1,000,000 values, and 10,000 rows in the lists of settings.
///
/// Make one for each drawing. When it is spent the drawing must not be used: what comes after is `null`.
#[derive(Debug)]
pub struct Budget {
    input: Cell<usize>,
    text: Cell<usize>,
    /// A step of work on a pattern may be a fraction. All of them are exact in a double.
    values: Cell<f64>,
    rows: Cell<usize>,
    /// The places in the data that were read, as a page counts those that it listens to. It has no cap here: whoever
    /// draws for a page holds it to the page's.
    listened: Cell<usize>,
    spent: Cell<bool>,
    /// The patterns that were read, as the page keeps them with the surface.
    patterns: RefCell<HashMap<String, Rc<Part>>>,
}

impl Default for Budget {
    fn default() -> Self {
        Self::new()
    }
}

impl Budget {
    /// A full one.
    #[must_use]
    pub fn new() -> Self {
        Self {
            input: Cell::new(MAX_CHARACTERS),
            text: Cell::new(MAX_CHARACTERS),
            values: Cell::new(MAX_VALUES),
            rows: Cell::new(MAX_ROWS),
            listened: Cell::new(0),
            spent: Cell::new(false),
            patterns: RefCell::default(),
        }
    }

    /// Whether the drawing has asked for more than it may.
    #[must_use]
    pub fn is_spent(&self) -> bool {
        self.spent.get()
    }

    /// The characters that functions worked on and the values that were looked at, for the tests that compare them
    /// with the page's.
    #[doc(hidden)]
    #[must_use]
    pub fn used(&self) -> (usize, f64) {
        (
            MAX_CHARACTERS - self.input.get(),
            MAX_VALUES - self.values.get(),
        )
    }

    /// The characters that were handed to views and the rows of their lists, for the same tests.
    #[doc(hidden)]
    #[must_use]
    pub fn handed(&self) -> (usize, usize) {
        (MAX_CHARACTERS - self.text.get(), MAX_ROWS - self.rows.get())
    }

    fn check(&self) -> Outcome<()> {
        if self.is_spent() {
            Err(Unresolved::Spent)
        } else {
            Ok(())
        }
    }

    fn take(&self, from: &Cell<usize>, amount: usize) -> Outcome<()> {
        self.check()?;
        match from.get().checked_sub(amount) {
            Some(left) => from.set(left),
            None => self.spent.set(true),
        }
        self.check()
    }

    fn take_values(&self, amount: f64) -> Outcome<()> {
        self.check()?;
        let left = self.values.get() - amount;
        if left < 0.0 {
            self.spent.set(true);
        } else {
            self.values.set(left);
        }
        self.check()
    }

    /// Values that are about to be looked at.
    pub(super) fn look_at(&self, values: usize) -> Outcome<()> {
        #[allow(clippy::cast_precision_loss)] // no list has 2^53 entries
        self.take_values(values as f64)
    }

    /// Characters that a function works on.
    pub(super) fn work_on(&self, characters: usize) -> Outcome<()> {
        self.take(&self.input, characters)
    }

    /// Characters that are handed to a view, or that a call made on the way there.
    pub(super) fn hand_on(&self, characters: usize) -> Outcome<()> {
        self.take(&self.text, characters)
    }

    /// A text that is handed to a view by something else than a setting, or `None` when the drawing is over.
    #[cfg(feature = "ssr")]
    pub(crate) fn hand_over(&self, text: &str) -> Option<()> {
        self.hand_on(super::value::units(text)).ok()
    }

    /// So many units of text are handed to a view beside its settings, or `None` when the drawing is over.
    #[cfg(feature = "ssr")]
    pub(crate) fn hand_over_units(&self, units: usize) -> Option<()> {
        self.hand_on(units).ok()
    }

    /// So many values are looked at by something else than a binding, or `None` when the drawing is over.
    #[cfg(feature = "ssr")]
    pub(crate) fn look_over(&self, values: usize) -> Option<()> {
        self.look_at(values).ok()
    }

    pub(super) fn add_rows(&self, rows: usize) -> Outcome<()> {
        self.take(&self.rows, rows)
    }

    /// A place in the data is read, by a path of so many parts and so many units. A page listens there, and counts a
    /// path of up to four parts as one place, each two parts more as one more, and so each 128 units
    /// (`renderer/tracked.ts`). It counts a place once for a setting. Here each read counts.
    pub(crate) fn listen(&self, parts: usize, units: usize) {
        let places = (parts.saturating_sub(1) >> 1).max(1) + (units >> 7);
        self.listened
            .set(self.listened.get().saturating_add(places));
    }

    /// How many places in the data were read, by a page's count.
    #[cfg(feature = "ssr")]
    pub(crate) fn listened(&self) -> usize {
        self.listened.get()
    }

    /// The pattern of that text, read once.
    pub(super) fn pattern(
        &self,
        text: &str,
        read: impl FnOnce() -> Outcome<Part>,
    ) -> Outcome<Rc<Part>> {
        if let Some(known) = self.patterns.borrow().get(text) {
            return Ok(Rc::clone(known));
        }
        self.take_values(MAKING)?;
        let made = Rc::new(read()?);
        let mut patterns = self.patterns.borrow_mut();
        if patterns.len() >= MAX_KEPT {
            patterns.clear();
        }
        patterns.insert(text.to_owned(), Rc::clone(&made));
        Ok(made)
    }
}

/// What one binding may still spend by itself, with everything inside it.
pub(super) struct Own {
    /// Calls inside the outermost one, and the work on patterns.
    steps: f64,
    /// Levels of calls inside the outermost one.
    depth: usize,
    /// Characters of templates to read, and to write.
    template: usize,
    output: usize,
}

impl Own {
    pub(super) fn new() -> Self {
        #[allow(clippy::cast_precision_loss)] // a thousand
        let steps = MAX_PARTS as f64;
        Self {
            steps,
            // The outermost call is free, so a template of 1,000 calls, or of calls 100 levels deep, still runs.
            depth: MAX_NESTING + 1,
            template: MAX_TEMPLATE,
            output: MAX_OUTPUT,
        }
    }

    /// Goes into a call. `leave` comes back out of it.
    pub(super) fn enter(&mut self) -> Outcome<()> {
        if self.steps < 0.0 || self.depth == 0 {
            let says = "One evaluation may not make more calls or nest them deeper.";
            return Err(Failure::limit(says).into());
        }
        self.steps -= 1.0;
        self.depth -= 1;
        Ok(())
    }

    pub(super) fn leave(&mut self) {
        self.depth += 1;
    }

    /// Steps of work on a pattern. They count for the drawing too, and there `longer` times once more: a page has no
    /// such count.
    pub(super) fn step(&mut self, steps: f64, longer: f64, budget: &Budget) -> Outcome<()> {
        self.steps -= steps;
        if self.steps < 0.0 {
            return Err(used_up("steps").into());
        }
        budget.take_values(steps * STEP * (1.0 + longer))
    }

    pub(super) fn read(&mut self, characters: usize) -> Outcome<()> {
        take(&mut self.template, characters, "text")
    }

    /// How much more its templates may write.
    pub(super) fn room(&self) -> usize {
        self.output
    }

    pub(super) fn write(&mut self, characters: usize) -> Outcome<()> {
        take(&mut self.output, characters, "output")
    }
}

fn take(from: &mut usize, amount: usize, what: &str) -> Outcome<()> {
    *from = from.checked_sub(amount).ok_or_else(|| used_up(what))?;
    Ok(())
}

fn used_up(what: &str) -> Failure {
    Failure::limit(format!(
        "One evaluation may not use more {what}: its limit is reached."
    ))
}
