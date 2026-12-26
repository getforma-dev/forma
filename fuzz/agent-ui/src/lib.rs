//! The fuzz targets of `forma-a2ui` and `forma-ag-ui`. What each one holds an input to is with the tests of its
//! crate, so that a short run of the same belongs to them. Here they meet libFuzzer.
#![allow(clippy::unwrap_used, clippy::expect_used, clippy::panic)]

#[allow(dead_code)] // the tests run it by themselves
mod mutate;
pub mod seeds;
#[path = "../../../crates/forma-ag-ui/tests/support/mod.rs"]
mod support;

#[path = "../../../crates/forma-a2ui/tests/support/fuzz.rs"]
mod a2ui;
#[path = "../../../crates/forma-ag-ui/tests/support/fuzz.rs"]
mod ag_ui;

pub use a2ui::{
    exercise_catalog as catalog, exercise_differ as differ, exercise_messages as messages,
    exercise_page as page, exercise_pattern as pattern, exercise_pointer as pointer,
};

pub fn request(input: &[u8]) -> bool {
    ag_ui::exercise_request(input)
}

pub fn patch(input: &[u8]) -> bool {
    ag_ui::exercise_patch(input)
}

pub fn thread(input: &[u8]) -> bool {
    ag_ui::exercise_thread(input)
}

/// Every other change is one of libFuzzer's own, at bytes. The rest are made to the tree of the JSON.
pub fn change(data: &mut [u8], size: usize, most: usize, seed: u32) -> usize {
    if seed % 2 == 0 {
        return libfuzzer_sys::fuzzer_mutate(data, size, most);
    }
    let mut random = mutate::Random::new(u64::from(seed));
    let changed = mutate::mutate(&data[..size], &data[..size], &mut random);
    if changed.len() > most {
        return size;
    }
    data[..changed.len()].copy_from_slice(&changed);
    changed.len()
}

/// One target.
#[macro_export]
macro_rules! target {
    ($name:ident) => {
        libfuzzer_sys::fuzz_target!(|input: &[u8]| {
            $crate::$name(input);
        });
        libfuzzer_sys::fuzz_mutator!(|data: &mut [u8], size: usize, max_size: usize, seed: u32| {
            $crate::change(data, size, max_size, seed)
        });
    };
}
