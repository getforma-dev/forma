//! What a model call cost, counted as AG-UI 1.0 counts it (`events/lifecycle.mdx`, "Token usage").

use std::fmt;

use serde::Serialize;

/// A part of a total, as a provider reports it.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Part {
    /// The provider's total has it already.
    Included(u64),
    /// The provider reports it beside a smaller total, so it is added to the total here.
    Beside(u64),
}

/// The tokens of a model call. Written as JSON it is a `TokenUsage` of AG-UI, without `provider` and
/// `model`.
///
/// The totals hold every token, cached and reasoning ones too. A count that is absent was not
/// reported, which is not the same as zero.
///
/// ```
/// use forma_a2ui::agent::{Part, Usage};
///
/// // This provider leaves the tokens it read from its cache out of its input count.
/// let usage = Usage::new(Some(200), Some(90)).cache_read(Part::Beside(1_000)).reasoning(Part::Included(40));
/// assert_eq!(usage.input_tokens(), Some(1_200));
/// assert_eq!(usage.total_tokens(), Some(1_290));
/// ```
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Usage {
    #[serde(skip_serializing_if = "Option::is_none")]
    input_tokens: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    output_tokens: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    total_tokens: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    reasoning_tokens: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    cached_input_tokens: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    cache_write_input_tokens: Option<u64>,
}

impl Usage {
    /// The provider's own two counts. Say with the other methods which parts they leave out.
    #[must_use]
    pub fn new(input: Option<u64>, output: Option<u64>) -> Self {
        Self {
            input_tokens: input,
            output_tokens: output,
            ..Self::default()
        }
        .totalled()
    }

    /// Input tokens that were read from the provider's cache.
    #[must_use]
    pub fn cache_read(mut self, part: Part) -> Self {
        self.cached_input_tokens = Some(count(part, &mut self.input_tokens));
        self.totalled()
    }

    /// Input tokens that were written to the provider's cache.
    #[must_use]
    pub fn cache_write(mut self, part: Part) -> Self {
        self.cache_write_input_tokens = Some(count(part, &mut self.input_tokens));
        self.totalled()
    }

    /// Output tokens the model spent on reasoning.
    #[must_use]
    pub fn reasoning(mut self, part: Part) -> Self {
        self.reasoning_tokens = Some(count(part, &mut self.output_tokens));
        self.totalled()
    }

    /// Every input token, cached or not.
    #[must_use]
    pub fn input_tokens(&self) -> Option<u64> {
        self.input_tokens
    }

    /// Every token the model wrote, reasoning included.
    #[must_use]
    pub fn output_tokens(&self) -> Option<u64> {
        self.output_tokens
    }

    /// Input and output together, when both were reported.
    #[must_use]
    pub fn total_tokens(&self) -> Option<u64> {
        self.total_tokens
    }

    fn totalled(mut self) -> Self {
        let both = self.input_tokens.zip(self.output_tokens);
        self.total_tokens = both.map(|(input, output)| input.saturating_add(output));
        self
    }
}

/// The part's own number. A part that stands beside a total goes into it. A total that was not
/// reported stays unknown: the part alone would be a wrong one.
fn count(part: Part, total: &mut Option<u64>) -> u64 {
    match part {
        Part::Included(count) => count,
        Part::Beside(count) => {
            *total = total.map(|total| total.saturating_add(count));
            count
        }
    }
}

/// The calls of a run together. A count is absent when no call reported it.
impl std::iter::Sum for Usage {
    fn sum<I: Iterator<Item = Self>>(calls: I) -> Self {
        let add = |one: Option<u64>, other: Option<u64>| match (one, other) {
            (Some(one), Some(other)) => Some(one.saturating_add(other)),
            (one, other) => one.or(other),
        };
        let sum = calls.fold(Self::default(), |sum, call| Self {
            input_tokens: add(sum.input_tokens, call.input_tokens),
            output_tokens: add(sum.output_tokens, call.output_tokens),
            total_tokens: None,
            reasoning_tokens: add(sum.reasoning_tokens, call.reasoning_tokens),
            cached_input_tokens: add(sum.cached_input_tokens, call.cached_input_tokens),
            cache_write_input_tokens: add(
                sum.cache_write_input_tokens,
                call.cache_write_input_tokens,
            ),
        });
        sum.totalled()
    }
}

impl fmt::Display for Usage {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        let write = |count: Option<u64>| count.map_or("?".to_owned(), |count| count.to_string());
        let (input, output) = (write(self.input_tokens), write(self.output_tokens));
        write!(formatter, "{input} tokens in, {output} out")
    }
}
