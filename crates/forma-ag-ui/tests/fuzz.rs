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
fn a_finding_is_written_out_with_every_byte_and_the_seed_of_the_run() {
    let said = |fails: fn(&[u8]) -> bool, seed: &[u8]| {
        let target = |input: &[u8]| {
            assert!(!fails(input), "found");
            true
        };
        let ends = std::panic::catch_unwind(|| campaign("one", &[seed.to_vec()], target));
        let says = ends.expect_err("a campaign ends at a finding");
        says.downcast_ref::<String>().expect("words").clone()
    };
    let seed = std::env::var("FUZZ_SEED").unwrap_or_else(|_| "532".to_owned());
    let no_text = said(
        |input| std::str::from_utf8(input).is_err(),
        b"{\"a\":\"\xc3\"}",
    );
    let ends = format!("with FUZZ_SEED={seed}, for b\"{{\\\"a\\\":\\\"\\xc3\\\"}}\"");
    assert!(no_text.ends_with(&ends), "{no_text}");
    let text = said(|input| input.contains(&b'!'), "é and more!".as_bytes());
    assert!(text.ends_with("for \"!\""), "{text}");
}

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
