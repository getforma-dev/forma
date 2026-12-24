//! Writes pairs of surfaces and their difference, one JSON object on a line, for the test that applies them in
//! the browser's engine: `e2e/agent-ui/difference.test.mjs`. It takes the seed and the number of pairs.

use std::io::{self, BufWriter, Write};

use forma_a2ui::{diff, Difference};
use serde_json::json;

#[path = "../tests/support/pairs.rs"]
#[allow(unreachable_pub, dead_code)] // the tests use the rest of it
mod pairs;

fn main() -> io::Result<()> {
    let mut numbers = std::env::args().skip(1).map(|text| text.parse());
    let (Some(Ok(seed)), Some(Ok(count))) = (numbers.next(), numbers.next()) else {
        return Err(io::Error::other("give the seed and the number of pairs"));
    };
    let count = usize::try_from(count).map_err(io::Error::other)?;
    let mut out = BufWriter::new(io::stdout().lock());
    for (old, new) in pairs::pairs(seed, count) {
        let refused = |problems| io::Error::other(format!("{problems:?}"));
        let (changes, paint) = match diff(&old, &new).map_err(refused)? {
            Difference::Changes(messages) => (Some(messages), new.paint().map_err(refused)?),
            Difference::FullPaint(paint) => (None, *paint),
        };
        let old = old.paint().map_err(refused)?;
        writeln!(
            out,
            "{}",
            json!({ "old": old, "changes": changes, "new": paint })
        )?;
    }
    out.flush()
}
