//! The data of its surfaces that a page returns with a request.

use serde_json::Value;

use crate::action::IssuedActions;
use crate::check::{judge_returned_data, Problem};
use crate::diff::json_bytes;
use crate::surface::typed;
use crate::types::{ErrorCode, RendererDataModel};

/// The most a page may return, of all surfaces together, in bytes of JSON.
const MAX_RETURNED: usize = 1_048_576;

/// Reads the standard's `a2uiRendererDataModel`: the data of each surface that was created with
/// [`Surface::send_data_model`](crate::Surface::send_data_model).
///
/// **It is user input**: it holds what a person typed, and a page can send anything.
///
/// # Errors
///
/// When it is not what the standard describes, is larger than 1,048,576 bytes, nests deeper than 50 levels, or
/// holds a surface that this thread does not have or did not create to return its data. Then none of it is
/// read. The request itself should go on without the data: a page whose last run was cut may still show a
/// surface that is gone here.
pub fn read_data_model(
    returned: &Value,
    issued: &IssuedActions,
) -> Result<RendererDataModel, Vec<Problem>> {
    let (model, refused) = read_each(returned, issued)?;
    match refused.into_iter().next() {
        Some(problem) => Err(vec![problem]),
        None => Ok(model),
    }
}

/// The same, surface by surface: the data that is taken, and why that of each other surface is not. An error
/// stands for the whole.
pub(crate) fn read_each(
    returned: &Value,
    issued: &IssuedActions,
) -> Result<(RendererDataModel, Vec<Problem>), Vec<Problem>> {
    let refused = |surface_id: &str, says: String| Problem {
        code: ErrorCode::DataError,
        surface_id: surface_id.to_owned(),
        component_id: None,
        path: String::new(),
        message: says,
    };
    // How deep it nests comes first: measuring its size goes through every level.
    let problems = judge_returned_data(returned);
    if !problems.is_empty() {
        return Err(problems);
    }
    if json_bytes(returned) > MAX_RETURNED {
        let says = format!("The returned data is larger than {MAX_RETURNED} bytes.");
        return Err(vec![refused("", says)]);
    }
    let mut model: RendererDataModel = typed(returned.clone())?;
    let mut problems = Vec::new();
    model.surfaces.retain(|id, _| {
        let says = match issued.sends_data_model(id) {
            Some(true) => return true,
            Some(false) => format!("Surface {id} was not created to return its data."),
            None => format!("Surface not found for the returned data: {id}."),
        };
        problems.push(refused(id, says));
        false
    });
    Ok((model, problems))
}
