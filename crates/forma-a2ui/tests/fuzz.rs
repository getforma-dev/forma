//! A short run of each fuzz target of this crate, on the stable compiler. `FUZZ_SECONDS` makes it longer, and
//! `fuzz/agent-ui/README.md` says what libFuzzer does with the same targets every night.

#[path = "../../../fuzz/agent-ui/src/mutate.rs"]
#[allow(unreachable_pub, dead_code)]
mod mutate;
#[path = "../../../fuzz/agent-ui/src/seeds.rs"]
#[allow(unreachable_pub, dead_code)]
mod seeds;
#[path = "support/fuzz.rs"]
#[allow(unreachable_pub)]
mod targets;

use mutate::campaign;

#[test]
fn a_data_path_is_read_back_as_it_was_written_or_refused() {
    campaign("pointer", &seeds::pointers(), targets::exercise_pointer);
}

#[test]
fn a_pattern_gets_one_answer_in_a_group_or_not() {
    campaign("pattern", &seeds::patterns(), targets::exercise_pattern);
}

#[test]
fn a_catalog_is_taken_again_or_refused_at_a_place() {
    campaign("catalog", &seeds::catalogs(), targets::exercise_catalog);
}

#[test]
fn a_message_is_taken_whole_or_changes_nothing() {
    campaign("messages", &seeds::messages(), targets::exercise_messages);
}

#[test]
fn what_a_page_sends_is_what_it_was_offered_or_refused() {
    campaign("page", &seeds::pages(), targets::exercise_page);
}

#[test]
fn the_difference_of_two_surfaces_leads_from_one_to_the_other() {
    campaign("differ", &seeds::surfaces(), targets::exercise_differ);
}
