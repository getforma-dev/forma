//! For the tests of the model kit: the arguments of the call that make some messages of the standard.

use serde_json::{json, Map, Value};

/// The components and the data of these messages, without what the application writes around them: the
/// list, the version, the kind of each message, the surface and the catalog.
///
/// One `createSurface` gives the arguments for a new surface, and `updateComponents` and `updateDataModel`
/// those for a surface that is up. A member that a message has beside its components and its data stays,
/// as a model might try to send it.
///
/// # Panics
///
/// When the messages hold what an answer has no place for: two lists of components, or another kind.
pub(crate) fn flat(messages: &Value) -> Value {
    let mut arguments = Map::new();
    for message in messages.as_array().expect("a list of messages") {
        let body = |kind: &str| message.get(kind).and_then(Value::as_object).cloned();
        if let Some(mut body) = body("createSurface") {
            body.remove("surfaceId");
            body.remove("catalogId");
            assert!(arguments.is_empty(), "a new surface is one message");
            arguments.extend(body);
        } else if let Some(body) = body("updateComponents") {
            let before = arguments.insert("components".to_owned(), body["components"].clone());
            assert!(before.is_none(), "an answer has one list of components");
        } else if let Some(mut body) = body("updateDataModel") {
            body.remove("surfaceId");
            let updates = arguments.entry("updateDataModel").or_insert(json!([]));
            updates.as_array_mut().expect("a list").push(body.into());
        } else {
            panic!("{message} has no place in an answer");
        }
    }
    arguments.into()
}
