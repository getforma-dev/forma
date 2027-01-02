//! A second surface beside the list, with `BESIDE=1`: how many things are on the list, and a field and a button of its
//! own. For the tests of a page with two surfaces, where a press on one leaves the other as it is, or changes it too.

use std::sync::Arc;

use forma_a2ui::typed::{path, Event};
use forma_a2ui::{Catalog, Problem, Surface};
use serde_json::json;

use crate::agent::basic::{Button, Column, Text, TextField};
use crate::Shopping;

pub(crate) fn surface(
    catalogs: &[Arc<Catalog>],
    shopping: &Shopping,
    remark: &str,
) -> Result<Surface, Vec<Problem>> {
    let mut surface = Surface::new("beside", catalogs)?;
    surface
        .add("root", Column::new().children(["count", "remark", "keep"]))?
        .add("count", Text::new().text(path("/count")))?
        .add(
            "remark",
            TextField::new().label("Remark").value(path("/remark")),
        )?
        .add(
            "keep",
            Button::new().child("keep_label").action(Event::new("keep")),
        )?
        .add("keep_label", Text::new().text("Keep"))?
        .data("/count", json!(format!("{} to buy", shopping.items.len())))?
        .data("/remark", json!(remark))?
        .send_data_model();
    Ok(surface)
}
