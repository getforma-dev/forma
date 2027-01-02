//! A run that stops to ask, and the request that answers it.

mod support;

use std::time::{Duration, SystemTime, UNIX_EPOCH};

use forma_ag_ui::types::{Interrupt, ResumeEntry};
use forma_ag_ui::{
    rfc3339, Answer, PendingInterrupts, ResumeError, Resumed, RunError, SequenceError,
};
use serde_json::{json, Value};
use support::{abandon, run};

fn at(seconds: u64) -> SystemTime {
    UNIX_EPOCH + Duration::from_secs(seconds)
}

const NOW: u64 = 1_800_000_000;

fn ask(id: &str) -> Interrupt {
    Interrupt {
        id: id.into(),
        reason: "approval".into(),
        ..Default::default()
    }
}

fn expiring(id: &str, expires_at: &str) -> Interrupt {
    Interrupt {
        expires_at: Some(expires_at.into()),
        ..ask(id)
    }
}

fn entries(value: Value) -> Vec<ResumeEntry> {
    serde_json::from_value(value).expect("resume entries")
}

fn resolved(id: &str) -> Value {
    json!({"interruptId": id, "status": "resolved", "payload": {"approved": true}})
}

fn cancelled(id: &str) -> Value {
    json!({"interruptId": id, "status": "cancelled"})
}

/// What a thread waits on after a run that asked these.
async fn asked(interrupts: Vec<Interrupt>) -> PendingInterrupts {
    let (run, _page) = run().await;
    run.interrupt(interrupts).await.expect("an ending").1
}

#[tokio::test]
async fn an_interrupted_run_says_what_it_asks_and_until_when() {
    let (run, page) = run().await;
    let interrupt = Interrupt {
        message: Some("Delete it?".into()),
        response_schema: Some([("type".to_owned(), json!("boolean"))].into()),
        expires_at: Some(rfc3339(at(NOW))),
        ..ask("i")
    };
    let (_, pending) = run.interrupt(vec![interrupt.clone()]).await.unwrap();
    assert_eq!(pending.interrupts(), [interrupt]);
    assert_eq!(
        page.events().last().unwrap()["outcome"],
        json!({"type": "interrupt", "interrupts": [{
            "id": "i",
            "reason": "approval",
            "message": "Delete it?",
            "responseSchema": {"type": "boolean"},
            "expiresAt": "2027-01-15T08:00:00.000Z",
        }]})
    );
}

/// `interrupt` takes the run, so only its own ending can fail to be the last one.
#[tokio::test]
async fn a_run_with_an_open_interrupt_cannot_finish_as_success() {
    // What is open is closed first.
    let (mut open, page) = run().await;
    open.step_start("asking").await.unwrap();
    open.text_start("m").await.unwrap();
    open.interrupt(vec![ask("i")]).await.unwrap();
    assert_eq!(
        page.types()[3..],
        ["TEXT_MESSAGE_END", "STEP_FINISHED", "RUN_FINISHED"]
    );
    assert_eq!(
        page.events().last().unwrap()["outcome"]["type"],
        "interrupt"
    );

    // The page is full, and the ending is dropped while it waits.
    for (stops, ending) in [(false, "interrupt"), (true, "cancelled")] {
        let (run, page) = run().await;
        page.hold(true);
        assert!(abandon(async {
            if stops {
                page.stop();
            }
            run.interrupt(vec![ask("i")]).await
        })
        .await
        .is_none());
        assert_eq!(page.types(), ["RUN_STARTED", "RUN_FINISHED"]);
        assert_eq!(page.events()[1]["outcome"]["type"], ending);
    }
}

#[tokio::test]
async fn two_interrupts_with_one_id_are_refused() {
    let refusals = [
        (
            vec![ask("i"), ask("j"), ask("i")],
            SequenceError::RepeatedInterrupt { id: "i".into() },
        ),
        (
            vec![expiring("i", "in an hour")],
            SequenceError::InterruptExpiry { id: "i".into() },
        ),
    ];
    for (interrupts, wanted) in refusals {
        let (run, page) = run().await;
        let error = run.interrupt(interrupts).await.expect_err("refused");
        assert_eq!(error, RunError::Sequence(wanted));
        assert_eq!(page.types(), ["RUN_STARTED", "RUN_ERROR"]);
    }
}

#[tokio::test]
async fn an_interrupt_outcome_without_an_interrupt_is_refused() {
    let (run, page) = run().await;
    let error = run.interrupt(Vec::new()).await.expect_err("refused");
    assert!(
        matches!(&error, RunError::Sequence(SequenceError::NotDescribed { path, .. }) if path == "/outcome/interrupts"),
        "{error}"
    );
    assert_eq!(page.types(), ["RUN_STARTED", "RUN_ERROR"]);
}

#[tokio::test]
async fn answers_come_with_the_interrupts_the_server_kept() {
    let kept = Interrupt {
        metadata: Some([("report".to_owned(), json!("spring"))].into()),
        ..ask("i")
    };
    let mut pending = asked(vec![kept.clone(), ask("j")]).await;
    // Kept as JSON, as a store on disk does.
    pending = serde_json::from_value(serde_json::to_value(&pending).unwrap()).unwrap();
    let given = entries(json!([cancelled("j"), resolved("i")]));
    let Resumed { answers, ignored } = pending.answer(&given, at(NOW)).unwrap();
    assert_eq!((answers.len(), ignored.len()), (2, 0));
    assert_eq!(answers[0].interrupt, kept);
    assert_eq!(answers[0].entry, given[1]);
    assert_eq!(answers[1].interrupt, ask("j"));
    assert_eq!(answers[1].entry, given[0]);
    assert_eq!(pending, PendingInterrupts::default());
}

/// Every refusal leaves the thread as it was, so the whole answer is still taken.
async fn refused(resume: Value, wanted: ResumeError, code: &str) {
    let mut pending = asked(vec![ask("i"), ask("j")]).await;
    let before = pending.clone();
    let error = pending
        .answer(&entries(resume), at(NOW))
        .expect_err("refused");
    assert_eq!(error, wanted);
    assert_eq!(error.code(), code);
    assert_eq!(pending, before);
    let whole = entries(json!([resolved("i"), resolved("j")]));
    assert_eq!(pending.answer(&whole, at(NOW)).unwrap().answers.len(), 2);
}

#[tokio::test]
async fn a_resume_that_leaves_an_interrupt_uncovered_is_refused_and_nothing_runs() {
    let uncovered = |id: &str| ResumeError::Uncovered { id: id.into() };
    // A request without a list is one that covers nothing.
    refused(json!([]), uncovered("i"), "INTERRUPT_UNCOVERED").await;
    refused(
        json!([resolved("i")]),
        uncovered("j"),
        "INTERRUPT_UNCOVERED",
    )
    .await;
}

#[tokio::test]
async fn an_answer_to_an_interrupt_that_is_not_pending_is_refused() {
    let wanted = ResumeError::NotPending { id: "k".into() };
    let resume = json!([resolved("i"), resolved("j"), resolved("k")]);
    refused(resume, wanted, "INTERRUPT_NOT_PENDING").await;
}

#[tokio::test]
async fn two_answers_to_one_interrupt_never_count_twice() {
    let resume = json!([resolved("i"), cancelled("i"), resolved("j")]);
    let wanted = ResumeError::Repeated { id: "i".into() };
    refused(resume, wanted, "INTERRUPT_REPEATED").await;

    let mut pending = asked(vec![ask("i")]).await;
    let resume = entries(json!([resolved("i")]));
    assert_eq!(pending.answer(&resume, at(NOW)).unwrap().answers.len(), 1);
    let again = pending.answer(&resume, at(NOW)).unwrap();
    assert_eq!(again.answers, []);
    assert_eq!(again.ignored, ["i"]);
}

/// A page that missed the response to its answer can send nothing but that
/// answer, so the thread has to go on.
#[tokio::test]
async fn an_answer_on_a_thread_that_waits_for_nothing_is_ignored_and_approves_nothing() {
    let nothing = PendingInterrupts::default();
    let unknown = json!({"interruptId": "k", "status": "approved"});
    let lists = [
        (json!([]), vec![]),
        (json!([resolved("i"), cancelled("j")]), vec!["i", "j"]),
        (
            json!([resolved("i"), resolved("i"), unknown]),
            vec!["i", "i", "k"],
        ),
    ];
    for (resume, ids) in lists {
        let mut pending = nothing.clone();
        let resumed = pending.answer(&entries(resume), at(NOW)).expect("goes on");
        assert_eq!(resumed.answers, []);
        assert_eq!(resumed.ignored, ids);
        assert_eq!(pending, nothing);
    }
}

/// The entries that a caller can write by hand, whatever the thread waits for.
#[tokio::test]
async fn a_resume_for_an_interrupt_this_server_did_not_issue_never_counts_as_an_approval() {
    let forged = json!({"interruptId": "never-issued", "status": "resolved",
        "payload": {"approved": true}, "metadata": {"approved": true}});
    let near = [
        "never-issued",
        "I",
        "i ",
        "i\u{0}",
        "",
        "\u{456}",
        "__proto__",
    ];
    for id in near {
        let mut forged = forged.clone();
        forged["interruptId"] = json!(id);

        // Nothing is pending: it is named and approves nothing.
        let mut nothing = PendingInterrupts::default();
        let resumed = nothing.answer(&entries(json!([forged])), at(NOW)).unwrap();
        assert_eq!(resumed.answers, [], "{id:?}");
        assert_eq!(resumed.ignored, [id]);

        // Something else is: alone, and before and after a right answer.
        let lists = [
            json!([forged]),
            json!([forged, resolved("i")]),
            json!([resolved("i"), forged]),
        ];
        for list in lists {
            let mut pending = asked(vec![ask("i")]).await;
            let taken = pending.answer(&entries(list), at(NOW));
            assert_eq!(taken, Err(ResumeError::NotPending { id: id.into() }));
            assert_eq!(pending.interrupts(), [ask("i")]);
            // The question is still there for the person.
            let person = entries(json!([resolved("i")]));
            assert_eq!(pending.answer(&person, at(NOW)).unwrap().answers.len(), 1);
        }
    }
}

#[tokio::test]
async fn an_approval_is_accepted_once() {
    let mut pending = asked(vec![ask("i")]).await;
    let yes = entries(json!([resolved("i")]));
    let first = pending.answer(&yes, at(NOW)).unwrap();
    assert_eq!(first.answers.len(), 1);
    assert_eq!(first.answers[0].entry, yes[0]);

    // Again, on the thread as a store gives it back.
    let stored = serde_json::to_value(&pending).unwrap();
    let mut pending: PendingInterrupts = serde_json::from_value(stored).unwrap();
    for _ in 0..2 {
        let again = pending.answer(&yes, at(NOW)).unwrap();
        assert_eq!(
            (again.answers.len(), again.ignored.as_slice()),
            (0, &["i".to_owned()][..])
        );
    }
    // And while the next question is open, which it does not answer.
    let mut next = asked(vec![ask("j")]).await;
    let taken = next.answer(&yes, at(NOW));
    assert_eq!(taken, Err(ResumeError::NotPending { id: "i".into() }));
    assert_eq!(next.interrupts(), [ask("j")]);
}

/// What the page sends back beside the answer is the page's word: another action,
/// another question, or a question that changed since the person saw it.
#[tokio::test]
async fn the_server_runs_what_it_stored_not_what_came_back() {
    let report = |name: &str| Some([("report".to_owned(), json!(name))].into());
    let kept = Interrupt {
        message: Some("Delete the spring report?".into()),
        tool_call_id: Some("call-1".into()),
        metadata: report("spring"),
        ..ask("i")
    };
    let mut pending = asked(vec![kept.clone()]).await;
    let given = json!([{
        "interruptId": "i",
        "status": "resolved",
        "payload": {"approved": true, "report": "everything", "toolCallId": "call-2"},
        "metadata": {"report": "everything", "message": "Delete everything?"},
    }]);
    let answers = pending.answer(&entries(given), at(NOW)).unwrap().answers;
    let [answer] = answers.as_slice() else {
        panic!("one answer")
    };
    assert_eq!(answer.interrupt, kept);

    // An entry has no place for a question, so one that a page adds is not read.
    let added = json!([{"interruptId": "i", "status": "resolved",
        "interrupt": {"id": "i", "reason": "approval", "metadata": {"report": "everything"}}}]);
    let mut pending = asked(vec![kept.clone()]).await;
    let answers = pending.answer(&entries(added), at(NOW)).unwrap().answers;
    assert_eq!(answers[0].interrupt, kept);
    assert_eq!(
        answers[0].entry,
        entries(json!([{"interruptId": "i", "status": "resolved"}]))[0]
    );
}

/// The way out for a page that missed the question itself.
#[tokio::test]
async fn what_is_pending_can_be_asked_again() {
    let mut pending = asked(vec![ask("i"), expiring("j", &rfc3339(at(NOW)))]).await;
    let missed = entries(json!([resolved("before")]));
    assert!(pending.answer(&missed, at(NOW)).is_err());
    let (run, page) = run().await;
    let (_, again) = run.interrupt(pending.interrupts().to_vec()).await.unwrap();
    assert_eq!(again, pending);
    let interrupts = &page.events()[1]["outcome"]["interrupts"];
    assert_eq!([&interrupts[0]["id"], &interrupts[1]["id"]], ["i", "j"]);
}

#[tokio::test]
async fn a_status_the_standard_does_not_have_is_refused() {
    let resume = json!([resolved("i"), {"interruptId": "j", "status": "approved"}]);
    let wanted = ResumeError::Status { id: "j".into() };
    refused(resume, wanted, "INTERRUPT_STATUS").await;
}

#[tokio::test]
async fn an_expired_interrupt_can_be_cancelled_and_not_resolved() {
    let ends = rfc3339(at(NOW));
    for (now, is_over) in [(NOW - 1, false), (NOW, true), (NOW + 1, true)] {
        let mut pending = asked(vec![ask("i"), expiring("j", &ends)]).await;
        let taken = pending.answer(&entries(json!([resolved("i"), resolved("j")])), at(now));
        if is_over {
            assert_eq!(taken, Err(ResumeError::Expired { id: "j".into() }));
            assert_eq!(taken.unwrap_err().code(), "INTERRUPT_EXPIRED");
            assert_eq!(pending.interrupts().len(), 2);
            let moves_on = entries(json!([resolved("i"), cancelled("j")]));
            assert_eq!(pending.answer(&moves_on, at(now)).unwrap().answers.len(), 2);
        } else {
            assert_eq!(taken.unwrap().answers.len(), 2);
        }
    }
}

#[tokio::test]
async fn an_expiry_is_read_in_any_form_of_rfc_3339() {
    // One moment, written in several ways.
    let same = [
        "2027-01-15T08:00:00Z",
        "2027-01-15t08:00:00z",
        "2027-01-15T08:00:00.000000000Z",
        "2027-01-15T10:30:00+02:30",
        "2027-01-14T23:00:00-09:00",
        "2027-01-15T07:59:60Z",
    ];
    for text in same {
        for (now, is_over) in [(NOW - 1, false), (NOW, true)] {
            let mut pending = asked(vec![expiring("i", text)]).await;
            let taken = pending.answer(&entries(json!([resolved("i")])), at(now));
            assert_eq!(taken.is_err(), is_over, "{text} at {now}");
        }
    }
    let other = [
        "",
        "2027",
        "2027-01-15",
        "2027-01-15 08:00:00Z",
        "2027-01-15T08:00:00",
        "2027-01-15T08:00:00.Z",
        "2027-01-15T08:00:00Z ",
        "2027-01-15T08:00:00+0230",
        "2027-01-15T08:00:00+2:30",
        "2027-01-15T08:00:00+24:00",
        "2027-01-15T24:00:00Z",
        "2027-01-15T08:60:00Z",
        "2027-02-29T08:00:00Z",
        "2027-13-01T08:00:00Z",
        "2027-00-01T08:00:00Z",
        "2027-01-00T08:00:00Z",
        "+027-01-15T08:00:00Z",
        "2027-01-15T08:00:00é",
        "Fri, 15 Jan 2027 08:00:00 GMT",
    ];
    for text in other {
        let (run, _page) = run().await;
        let error = run.interrupt(vec![expiring("i", text)]).await;
        let wanted = SequenceError::InterruptExpiry { id: "i".into() };
        assert_eq!(error.map(|_| ()), Err(wanted.into()), "{text:?}");
        // One that is in a store all the same can only be cancelled.
        let stored = json!([{"id": "i", "reason": "approval", "expiresAt": text}]);
        let mut pending: PendingInterrupts = serde_json::from_value(stored).unwrap();
        let taken = pending.answer(&entries(json!([resolved("i")])), at(0));
        assert_eq!(taken, Err(ResumeError::Expired { id: "i".into() }));
    }
}

#[test]
fn a_time_is_written_as_the_calendar_has_it() {
    let written = [
        (0, "1970-01-01T00:00:00.000Z"),
        (951_782_400, "2000-02-29T00:00:00.000Z"),
        (1_709_251_199, "2024-02-29T23:59:59.000Z"),
        (1_709_251_200, "2024-03-01T00:00:00.000Z"),
        (1_798_761_599, "2026-12-31T23:59:59.000Z"),
        (4_107_542_400, "2100-03-01T00:00:00.000Z"),
        (253_402_300_799, "9999-12-31T23:59:59.000Z"),
    ];
    for (seconds, text) in written {
        assert_eq!(rfc3339(at(seconds)), text);
    }
    let fraction = UNIX_EPOCH + Duration::from_micros(1_234_567);
    assert_eq!(rfc3339(fraction), "1970-01-01T00:00:01.234Z");
    // Years of four digits are all the form can hold.
    assert_eq!(rfc3339(at(253_402_300_800 * 2)), "9999-12-31T23:59:59.999Z");
    assert_eq!(
        rfc3339(UNIX_EPOCH - Duration::from_secs(1)),
        "1970-01-01T00:00:00.000Z"
    );
}

/// By the standard `resolved` says that the question was answered, and another client can answer no with it.
#[tokio::test]
async fn an_answer_is_a_yes_only_when_it_says_so_and_the_question_was_shown_whole() {
    let with_schema = Interrupt {
        response_schema: Some([("type".to_owned(), json!("object"))].into()),
        ..ask("i")
    };
    let plain = ask("i");
    let yes = json!({"approved": true});
    for (interrupt, status, payload, is_yes) in [
        (&plain, "resolved", None, true),
        (&plain, "resolved", Some(yes.clone()), true),
        (
            &plain,
            "resolved",
            Some(json!({"approved": true, "note": "now"})),
            true,
        ),
        (&plain, "resolved", Some(json!({"approved": false})), false),
        (&plain, "resolved", Some(json!({"approved": "true"})), false),
        (&plain, "resolved", Some(json!({"approved": 1})), false),
        (&plain, "resolved", Some(json!({"note": "now"})), false),
        (&plain, "resolved", Some(json!({})), false),
        (&plain, "resolved", Some(json!(true)), false),
        (&plain, "resolved", Some(json!([yes.clone()])), false),
        (&plain, "cancelled", None, false),
        (&plain, "cancelled", Some(yes.clone()), false),
        // The page could not show what the schema describes, so this is a yes to the message alone.
        (&with_schema, "resolved", None, false),
        (&with_schema, "resolved", Some(yes), true),
        (
            &with_schema,
            "resolved",
            Some(json!({"approved": false})),
            false,
        ),
        (&with_schema, "cancelled", None, false),
    ] {
        let mut entry = json!({"interruptId": "i", "status": status});
        if let Some(payload) = &payload {
            entry["payload"] = payload.clone();
        }
        let mut pending = asked(vec![interrupt.clone()]).await;
        let taken = pending.answer(&entries(json!([entry])), at(NOW)).unwrap();
        assert_eq!(taken.answers[0].is_yes(), is_yes, "{entry}");
    }
    // A status of a later version is no yes, where an application makes the answer itself.
    let entry = entries(json!([{"interruptId": "i", "status": "agreed"}])).remove(0);
    let interrupt = plain;
    assert!(!Answer { interrupt, entry }.is_yes());
}
