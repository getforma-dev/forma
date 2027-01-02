//! What to send when a surface changes: the least that turns the old one into the new one.

use std::io;

use serde::Serialize;
use serde_json::{json, Map, Value};

use crate::check::Problem;
use crate::data_model::{longest_list, MAX_LIST_INDEX};
use crate::pointer;
use crate::surface::{message, typed, Surface};
use crate::types::AgentToRendererMessage;

/// How many messages a page keeps for one surface before it asks for a full paint
/// (`docs/design/agent-ui/BRIDGE.md`, 2.4). A change that needs more is a full paint now.
const MAX_MESSAGES: usize = 200;

/// How a page gets from one surface to the next.
#[derive(Debug, Clone, PartialEq)]
pub enum Difference {
    /// These messages, in this order, on the surface that is there. None when nothing changed.
    Changes(Vec<AgentToRendererMessage>),
    /// The new surface as one `createSurface`. The page has to drop the old one first.
    FullPaint(Box<AgentToRendererMessage>),
}

/// The least to send to a page that shows `old`, so that it shows `new`.
///
/// Data and components travel in messages of their own. A component that changed is sent whole, because the
/// standard has nothing smaller. Data is written where it changed:
///
/// - **A member of an object that did not change is not sent again**, also in the rows of a list. A person may
///   have typed into it since. Only when the change would otherwise be a full paint, which carries all of the
///   data, is an object written whole where that is shorter, the deepest ones first.
/// - Only members that the data names can be left alone. Give every path that an input is bound to a first
///   value, such as `""`: a write of the object around it deletes what was typed at a path without one.
/// - A list is written whole when that is shorter than its changed items one by one and sends no such member
///   again. When it gets longer its rows may have moved, so only the length counts. When it gets shorter it has
///   to be written whole, because the standard cannot remove an item.
/// - An object that gets a `null` is written whole, because a write of `null` deletes.
///
/// The messages were applied to `old` before they are given back, and gave `new`. The answer is a full
/// paint when they did not, when they are more bytes than the paint, and when they are more than 200. So it
/// is when the id, the catalog or [`Surface::send_data_model`] differs, which only a creation can say.
///
/// A component that `new` does not have stays on the page, where nothing names it any more: the standard
/// cannot delete one.
///
/// # Errors
///
/// Why `new` cannot be painted.
pub fn diff(old: &Surface, new: &Surface) -> Result<Difference, Vec<Problem>> {
    let (paint, changes) = compare(old, new)?;
    Ok(changes.map_or_else(
        || Difference::FullPaint(Box::new(paint)),
        Difference::Changes,
    ))
}

/// The full paint of `new`, and the changes when they do instead.
pub(crate) fn compare(
    old: &Surface,
    new: &Surface,
) -> Result<(AgentToRendererMessage, Option<Vec<AgentToRendererMessage>>), Vec<Problem>> {
    let paint = new.paint()?;
    let changes = changes(old, new, json_bytes(&paint));
    let changes = changes.map(|messages| messages.into_iter().map(typed).collect());
    Ok((paint, changes.transpose()?))
}

/// The messages that make `new` of both: of `old`, as the page has the surface, and of `kept`, as its thread has it.
/// `changes` are those of the page alone. The two differ in what a person typed.
#[cfg(feature = "agui")]
pub(crate) fn of_both(
    old: &Surface,
    kept: &Surface,
    new: &Surface,
    changes: Vec<AgentToRendererMessage>,
) -> Option<Vec<AgentToRendererMessage>> {
    let (_, of_kept) = compare(kept, new).ok()?;
    let of_kept = of_kept?;
    let both: Vec<_> = changes.into_iter().chain(of_kept.iter().cloned()).collect();
    let makes = |messages: &[AgentToRendererMessage]| {
        let messages: Vec<Value> = messages.iter().map(|message| json!(message)).collect();
        turns(old, new, &messages) && turns(kept, new, &messages)
    };
    [of_kept, both].into_iter().find(|messages| makes(messages))
}

/// The messages, if they are allowed, right, and no more bytes than `most`.
fn changes(old: &Surface, new: &Surface, most: usize) -> Option<Vec<Value>> {
    let created = |surface: &Surface| {
        let catalog = surface.catalog_id().map(str::to_owned);
        (surface.id().to_owned(), catalog, surface.returns_data())
    };
    if created(old) != created(new) {
        return None;
    }
    let ids = new.component_ids().iter();
    let components = ids.filter(|id| old.get(id) != new.get(id));
    let components: Vec<&Value> = components.filter_map(|id| new.get(id)).collect();
    let message = |kind: &str, mut body: Value| {
        body["surfaceId"] = json!(new.id());
        message(kind, body)
    };
    let components: Vec<Value> = (!components.is_empty())
        .then(|| message("updateComponents", json!({ "components": components })))
        .into_iter()
        .collect();
    let bytes = |messages: &[Value]| messages.iter().map(json_bytes).sum::<usize>();

    let (before, after) = (old.model(), new.model());
    let empty = message("updateDataModel", json!({ "path": "", "value": 0 }));
    let room = MAX_MESSAGES - components.len();
    let write = |mut writes: Vec<Write>| {
        if writes.len() > room {
            return None;
        }
        // A list that loses rows does so before another gains them, or the surface could draw too much on the way.
        writes.sort_by_key(|write| !write.shrinks);
        let writes = writes.into_iter().map(|write| {
            let value = write.value.unwrap_or(&Value::Null);
            let body = if write.path.is_empty() {
                json!({ "value": value })
            } else {
                json!({ "path": write.path, "value": value })
            };
            message("updateDataModel", body)
        });
        let writes: Vec<Value> = writes.collect();
        (bytes(&writes) + bytes(&components) <= most).then_some(writes)
    };
    // A full paint would send every member again, so before that some objects are written whole. The deepest go
    // first, because they send the least that did not change.
    let mut keep = usize::MAX;
    let writes = loop {
        let planner = Planner {
            // Two quotes and one digit stand where the path and the value go.
            envelope: json_bytes(&empty) - 3,
            room,
            keep,
        };
        let plan = planner.change("", &before, &after)?;
        if let Some(writes) = write(plan.writes) {
            break writes;
        }
        keep = plan.held?;
    };

    // One order may pass through a surface that draws too much where the other does not.
    let data_first: Vec<Value> = writes.iter().chain(&components).cloned().collect();
    let data_last: Vec<Value> = components.iter().chain(&writes).cloned().collect();
    [data_first, data_last]
        .into_iter()
        .find(|messages| turns(old, new, messages))
}

/// Whether a page that shows `old` takes these messages, and then shows `new`.
fn turns(old: &Surface, new: &Surface, messages: &[Value]) -> bool {
    let mut page = old.page();
    let took = page.complete(old.id()).is_ok()
        && messages.iter().all(|message| page.check(message).is_ok())
        && page.complete(old.id()).is_ok();
    let shows = page.surface(old.id()).is_some_and(|state| {
        let mut ids = new.component_ids().iter();
        ids.all(|id| state.component(id) == new.get(id)) && state.data() == new.model()
    });
    took && shows
}

/// One write to the data.
struct Write<'a> {
    path: String,
    /// `None` deletes.
    value: Option<&'a Value>,
    /// Whether the lists here get shorter.
    shrinks: bool,
}

/// The writes that make one place in the data new.
#[derive(Default)]
struct Plan<'a> {
    writes: Vec<Write<'a>>,
    bytes: usize,
    /// A member of an object here stays as it is, and a write of the whole place would send it again.
    keeps: bool,
    /// How deep the deepest place is that was not written whole only because of [`Planner::keep`].
    held: Option<usize>,
}

impl<'a> Plan<'a> {
    fn add(&mut self, inner: Self) {
        self.keeps |= inner.keeps;
        self.held = self.held.max(inner.held);
        self.bytes += inner.bytes;
        self.writes.extend(inner.writes);
    }
}

struct Planner {
    /// The bytes of a message without its path and its value.
    envelope: usize,
    /// The most writes there may be.
    room: usize,
    /// A place less deep than this is not written whole when a member in it stays. The root is 0 deep.
    keep: usize,
}

impl Planner {
    /// Writes a place whole. `None` for the old value when nothing is there, and for the new one to delete.
    fn write<'a>(&self, path: &str, old: Option<&Value>, value: Option<&'a Value>) -> Plan<'a> {
        let bytes = self.envelope + json_bytes(&path) + value.map_or(4, json_bytes);
        Plan {
            writes: vec![Write {
                path: path.to_owned(),
                value,
                shrinks: old.map_or(0, longest_list) > value.map_or(0, longest_list),
            }],
            bytes,
            keeps: false,
            held: None,
        }
    }

    /// `None` when no write at this place or below it can say the change, so the value around it has to.
    fn change<'a>(&self, path: &str, old: &Value, new: &'a Value) -> Option<Plan<'a>> {
        if old == new {
            return Some(Plan::default());
        }
        let inside = match (old, new) {
            (Value::Object(old), Value::Object(new)) => self.members(path, old, new),
            (Value::Array(old), Value::Array(new)) => self.items(path, old, new),
            _ => None,
        };
        if let Some(mut inside) = inside {
            let depth = path.matches('/').count();
            if inside.keeps && depth < self.keep {
                inside.held = inside.held.max(Some(depth));
                return Some(inside);
            }
            let whole = self.write(path, Some(old), Some(new));
            let better = whole.bytes <= inside.bytes || inside.writes.len() > self.room;
            return Some(if better { whole } else { inside });
        }
        (!new.is_null()).then(|| self.write(path, Some(old), Some(new)))
    }

    fn members<'a>(
        &self,
        path: &str,
        old: &Map<String, Value>,
        new: &'a Map<String, Value>,
    ) -> Option<Plan<'a>> {
        let mut plan = Plan::default();
        for (name, before) in old.iter().filter(|(name, _)| !new.contains_key(*name)) {
            plan.add(self.write(&member(path, name)?, Some(before), None));
        }
        for (name, value) in new {
            let before = old.get(name);
            if before == Some(value) {
                plan.keeps = true;
                continue;
            }
            let path = member(path, name)?;
            plan.add(match before {
                Some(before) => self.change(&path, before, value)?,
                None if value.is_null() => return None,
                None => self.write(&path, None, Some(value)),
            });
        }
        Some(plan)
    }

    fn items<'a>(&self, path: &str, old: &[Value], new: &'a [Value]) -> Option<Plan<'a>> {
        if new.len() < old.len() {
            return None;
        }
        let mut plan = Plan::default();
        for (index, value) in new.iter().enumerate() {
            let before = old.get(index);
            if before == Some(value) {
                plan.keeps |= has_members(value);
                continue;
            }
            if index > MAX_LIST_INDEX {
                return None;
            }
            let path = pointer::join(path, &index.to_string());
            plan.add(match before {
                // A delete leaves a null in a list, and does nothing past its end.
                Some(before) if value.is_null() => self.write(&path, Some(before), None),
                None if value.is_null() => return None,
                Some(before) => self.change(&path, before, value)?,
                None => self.write(&path, None, Some(value)),
            });
        }
        // The rows of a list that got longer may have moved, and then what was typed belongs to no place.
        plan.keeps &= new.len() == old.len();
        Some(plan)
    }
}

/// Whether there is an object with a member in here.
fn has_members(value: &Value) -> bool {
    match value {
        Value::Object(members) => !members.is_empty(),
        Value::Array(items) => items.iter().any(has_members),
        _ => false,
    }
}

/// The path of a member. The standard drops empty segments, so a member with an empty name has none.
fn member(path: &str, name: &str) -> Option<String> {
    (!name.is_empty()).then(|| pointer::join(path, name))
}

/// The length of a value as JSON.
pub(crate) fn json_bytes(value: &(impl Serialize + ?Sized)) -> usize {
    struct Count(usize);
    impl io::Write for Count {
        fn write(&mut self, bytes: &[u8]) -> io::Result<usize> {
            self.0 += bytes.len();
            Ok(bytes.len())
        }
        fn flush(&mut self) -> io::Result<()> {
            Ok(())
        }
    }
    let mut count = Count(0);
    // Every name in a value of JSON is a string, and counting takes everything, so this cannot fail.
    let _ = serde_json::to_writer(&mut count, value);
    count.0
}
