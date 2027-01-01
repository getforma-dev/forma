//! The Server-Sent Events framing of a run: one event, one `data:` line, LF.

use std::io::{self, Write};

use serde::Serialize;

use crate::check::MAX_DEPTH;
use crate::types::Event;

/// A comment every reader skips. Sent while a run is quiet, so that the page
/// can tell a run that thinks from a connection that died.
pub const KEEP_ALIVE: &[u8] = b": keep-alive\n\n";

/// The headers of a run response: an event stream, never stored by a cache,
/// and never read as anything else.
pub const RESPONSE_HEADERS: [(&str, &str); 3] = [
    ("content-type", "text/event-stream"),
    ("cache-control", "no-store"),
    ("x-content-type-options", "nosniff"),
];

/// One event as it goes over the wire: `data: `, the JSON object, and a blank
/// line. JSON escapes a line break inside a string, so the object is one line.
///
/// # Errors
///
/// When the event is nested deeper than [`MAX_DEPTH`]. A page refuses it too.
pub fn frame(event: &Event) -> Result<Vec<u8>, serde_json::Error> {
    let mut bytes = b"data: ".to_vec();
    write_json(event, &mut bytes)?;
    bytes.extend_from_slice(b"\n\n");
    Ok(bytes)
}

/// How long the [`frame`] of an event is, without making it.
pub(crate) fn frame_len(event: &Event) -> Result<usize, serde_json::Error> {
    struct Count(usize);
    impl Write for Count {
        fn write(&mut self, bytes: &[u8]) -> io::Result<usize> {
            self.0 += bytes.len();
            Ok(bytes.len())
        }

        fn flush(&mut self) -> io::Result<()> {
            Ok(())
        }
    }
    let mut count = Count(b"data: \n\n".len());
    write_json(event, &mut count)?;
    Ok(count.0)
}

/// Writes `value` as JSON, and stops with an error past [`MAX_DEPTH`]. Without
/// the stop, a deep enough value overflows the stack, which no caller can catch.
pub(crate) fn write_json(value: &impl Serialize, out: impl Write) -> serde_json::Result<()> {
    let writer = Shallow {
        out,
        depth: 0,
        in_string: false,
        escaped: false,
    };
    serde_json::to_writer(writer, value)
}

/// Counts the brackets that are open in the JSON passing through it.
struct Shallow<W> {
    out: W,
    depth: usize,
    in_string: bool,
    escaped: bool,
}

impl<W: Write> Write for Shallow<W> {
    fn write(&mut self, bytes: &[u8]) -> io::Result<usize> {
        for byte in bytes {
            match byte {
                _ if self.escaped => self.escaped = false,
                b'\\' => self.escaped = true,
                b'"' => self.in_string = !self.in_string,
                _ if self.in_string => {}
                b'{' | b'[' => self.depth += 1,
                b'}' | b']' => self.depth = self.depth.saturating_sub(1),
                _ => {}
            }
            if self.depth > MAX_DEPTH {
                let message = format!("nested deeper than {MAX_DEPTH} levels");
                return Err(io::Error::new(io::ErrorKind::InvalidInput, message));
            }
        }
        self.out.write_all(bytes)?;
        Ok(bytes.len())
    }

    fn flush(&mut self) -> io::Result<()> {
        self.out.flush()
    }
}
