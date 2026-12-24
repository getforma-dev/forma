//! Writes the builders of a catalog to a file, for a project that keeps them in its repository. A build script does
//! the same with the same function. In a checkout of this repository:
//!
//! ```sh
//! cargo run -p forma-a2ui --features build --example write_builders -- catalog.json src/catalog.rs
//! ```

fn main() -> std::io::Result<()> {
    let mut paths = std::env::args_os().skip(1);
    let (Some(document), Some(to)) = (paths.next(), paths.next()) else {
        let usage = "usage: write_builders <catalog.json> <builders.rs>";
        return Err(std::io::Error::other(usage));
    };
    forma_a2ui::build::write_builders(document, to)
}
