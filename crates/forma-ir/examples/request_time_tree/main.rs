//! `request_time_tree <arrangement.json> <folder of modules>` writes the HTML
//! of an arrangement to standard output. A browser test hands that HTML to
//! strict adoption (`packages/a2ui/e2e/walker.spec.ts`).
#![allow(clippy::print_stdout, clippy::print_stderr, missing_docs)]

mod arrange;

use forma_ir::ArrangementLimits;
use std::path::Path;
use std::process::ExitCode;

fn run() -> Result<String, String> {
    let mut arguments = std::env::args().skip(1);
    let (Some(arrangement), Some(folder)) = (arguments.next(), arguments.next()) else {
        return Err("usage: request_time_tree <arrangement.json> <folder of modules>".to_string());
    };
    let text =
        std::fs::read_to_string(&arrangement).map_err(|error| format!("{arrangement}: {error}"))?;
    let arrangement = serde_json::from_str(&text).map_err(|error| error.to_string())?;
    let views = arrange::load_views(&arrangement, Path::new(&folder))?;
    arrange::render(&arrangement, &views, ArrangementLimits::default())
        .map(|output| output.html)
        .map_err(|failure| failure.to_string())
}

fn main() -> ExitCode {
    match run() {
        Ok(html) => {
            print!("{html}");
            ExitCode::SUCCESS
        }
        Err(error) => {
            eprintln!("{error}");
            ExitCode::FAILURE
        }
    }
}
