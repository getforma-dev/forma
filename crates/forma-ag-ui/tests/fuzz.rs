//! A short run of each fuzz target of this crate, on the stable compiler. `FUZZ_SECONDS` makes it longer, and
//! `fuzz/agent-ui/README.md` says what libFuzzer does with the same targets every night.

#[path = "../../../fuzz/agent-ui/src/mutate.rs"]
#[allow(unreachable_pub, dead_code)]
mod mutate;
#[path = "../../../fuzz/agent-ui/src/seeds.rs"]
#[allow(unreachable_pub, dead_code)]
mod seeds;
mod support;
#[path = "support/fuzz.rs"]
mod targets;

use mutate::campaign;

#[test]
fn a_request_is_read_again_as_it_was_or_refused() {
    campaign("request", &seeds::requests(), targets::exercise_request);
}

#[test]
fn a_patch_is_applied_whole_or_not_at_all() {
    campaign("patch", &seeds::patches(), targets::exercise_patch);
}

#[test]
fn a_thread_holds_together_whatever_is_asked_of_it() {
    campaign("thread", &seeds::threads(), targets::exercise_thread);
}
