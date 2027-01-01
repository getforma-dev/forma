//! What a page learns of a failure: a code and a sentence written in the source.

mod support;

use forma_ag_ui::{RunError, SequenceError};
use serde_json::json;
use support::{event, run};

#[tokio::test]
async fn an_error_and_a_step_carry_what_the_application_says_of_them_in_numbers() {
    let (mut run, page) = run().await;
    let parts = [
        ("reports.parts", 3.into()),
        ("reports.isLong", true.into()),
        ("reports.kind", "yearly".into()),
    ];
    run.step_start_with("writing", parts).await.unwrap();
    run.step_finish_with("writing", [("reports.done", 2.into())])
        .await
        .unwrap();
    let wait = [("reports.retryAfter", 300.into())];
    run.fail_with("That was the last one for today.", "REPORT_LIMIT", wait)
        .await
        .unwrap();
    assert_eq!(
        page.events()[1..],
        [
            json!({"type": "STEP_STARTED", "stepName": "writing", "metadata": {"reports.parts": 3, "reports.isLong": true, "reports.kind": "yearly"}}),
            json!({"type": "STEP_FINISHED", "stepName": "writing", "metadata": {"reports.done": 2}}),
            json!({"type": "RUN_ERROR", "message": "That was the last one for today.", "code": "REPORT_LIMIT", "metadata": {"reports.retryAfter": 300}}),
        ]
    );
}

#[tokio::test]
async fn run_error_carries_a_code_and_a_fixed_sentence_never_the_source_error() {
    const SECRET: &str = "401 from api.provider.example: invalid key sk-live-0123";
    async fn ask_the_model() -> Result<String, String> {
        Err(SECRET.to_owned())
    }

    let (mut run, page) = run().await;
    run.text_start("m").await.unwrap();
    let error = ask_the_model().await.expect_err("the model fails");
    run.fail("The report could not be written.", "REPORT_FAILED")
        .await
        .unwrap();
    // The developer has the whole text. The page has the two fixed ones.
    assert_eq!(error, SECRET);
    let last = json!({"type": "RUN_ERROR", "message": "The report could not be written.", "code": "REPORT_FAILED"});
    assert_eq!(page.events()[2..], [last]);

    // The same when the work gives up with `?`, and when it panics.
    let (mut run, page) = support::run().await;
    let gave_up: Result<(), String> = async move {
        run.text_start("m")
            .await
            .map_err(|error| error.to_string())?;
        ask_the_model().await.map(drop)
    }
    .await;
    assert_eq!(gave_up, Err(SECRET.to_owned()));
    let (panicking, panicked_page) = support::run().await;
    let panicked = tokio::spawn(async move {
        let _run = panicking;
        panic!("{SECRET}");
    });
    assert!(panicked.await.is_err());
    for page in [page, panicked_page] {
        let last = page.events().pop().unwrap();
        assert_eq!(last["type"], "RUN_ERROR");
        assert_eq!(last["code"], "RUN_ABANDONED");
        assert_eq!(last["message"], "The run ended before it was finished.");
        assert!(!format!("{:?}", page.events()).contains("sk-live"));
    }
}

#[tokio::test]
async fn a_refusal_tells_the_developer_which_rule_and_which_item() {
    let (mut run, page) = run().await;
    let error = run.text_content("m-7", "d").await.unwrap_err();
    assert_eq!(error.to_string(), "the message `m-7` is not open");
    let unknown = event(json!({"type": "TEXT_MESSAGE_START", "messageId": "m", "role": "robot"}));
    let error = run.emit(unknown).await.unwrap_err();
    assert!(matches!(
        &error,
        RunError::Sequence(SequenceError::NotDescribed { .. })
    ));
    let text = error.to_string();
    assert!(
        text.contains("`/role`") && text.contains("\"assistant\""),
        "{text}"
    );
    assert_eq!(page.types(), ["RUN_STARTED"]);
}
