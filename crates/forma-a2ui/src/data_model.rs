//! The data of one surface, written by the rules of the page's own data model
//! (`packages/a2ui/src/engine/data-model.ts`).

use std::collections::BTreeMap;

use serde_json::{Map, Value};

use crate::check::MAX_DEPTH;

/// The largest list index a path may write: `data_model.yaml` takes 10,000 and refuses 10,001.
pub(crate) const MAX_LIST_INDEX: usize = 10_000;

/// Why a write was refused.
#[derive(Debug, PartialEq, Eq)]
pub(crate) enum Refused {
    /// It would nest deeper than the cap.
    TooDeep,
    /// What is there does not take it. The sentence goes on from the path.
    Path(String),
}

/// A value of the data.
///
/// A list holds only the items that were written. One short message may write index 10,000 at each of
/// many levels, and the empty places before it must not cost memory.
#[derive(Debug, Clone)]
enum Node {
    Scalar(Value),
    List {
        items: BTreeMap<usize, Node>,
        length: usize,
    },
    Object(BTreeMap<String, Node>),
}

impl From<&Value> for Node {
    fn from(value: &Value) -> Self {
        match value {
            Value::Array(items) => Self::List {
                items: items.iter().map(Self::from).enumerate().collect(),
                length: items.len(),
            },
            Value::Object(object) => Self::Object(
                object
                    .iter()
                    .map(|(name, value)| (name.clone(), Self::from(value)))
                    .collect(),
            ),
            scalar => Self::Scalar(scalar.clone()),
        }
    }
}

impl Node {
    fn is_null(&self) -> bool {
        matches!(self, Self::Scalar(Value::Null))
    }

    fn member(&self, name: &str) -> Option<&Self> {
        match self {
            Self::Scalar(_) => None,
            Self::List { items, .. } => items.get(&index(name)?),
            Self::Object(object) => object.get(name),
        }
    }

    fn at(&self, segments: &[String]) -> Option<&Self> {
        segments
            .iter()
            .try_fold(self, |node, name| node.member(name))
    }

    fn value(&self) -> Value {
        match self {
            Self::Scalar(value) => value.clone(),
            Self::List { items, length } => {
                let item = |index| items.get(&index).map_or(Value::Null, Self::value);
                Value::Array((0..*length).map(item).collect())
            }
            Self::Object(object) => {
                let members = object
                    .iter()
                    .map(|(name, node)| (name.clone(), node.value()));
                Value::Object(members.collect::<Map<_, _>>())
            }
        }
    }

    /// Puts a value at a path that was found to take it, and makes the containers on the way.
    fn put(&mut self, segments: &[String], value: Self) {
        let Some((name, rest)) = segments.split_first() else {
            *self = value;
            return;
        };
        if self.is_null() {
            *self = match index(name) {
                Some(_) => Self::List {
                    items: BTreeMap::new(),
                    length: 0,
                },
                None => Self::Object(BTreeMap::new()),
            };
        }
        let empty = Self::Scalar(Value::Null);
        match self {
            Self::Scalar(_) => {}
            Self::List { items, length } => {
                if let Some(index) = index(name) {
                    *length = (*length).max(index + 1);
                    items.entry(index).or_insert(empty).put(rest, value);
                }
            }
            Self::Object(object) => object.entry(name.clone()).or_insert(empty).put(rest, value),
        }
    }

    /// An object loses the key. A list keeps its length.
    fn remove(&mut self, segments: &[String]) {
        let Some((name, rest)) = segments.split_first() else {
            return;
        };
        let last = rest.is_empty();
        match self {
            Self::Scalar(_) => {}
            Self::List { items, .. } => {
                let Some(index) = index(name) else { return };
                if last {
                    items.remove(&index);
                } else if let Some(item) = items.get_mut(&index) {
                    item.remove(rest);
                }
            }
            Self::Object(object) => {
                if last {
                    object.remove(name);
                } else if let Some(member) = object.get_mut(name) {
                    member.remove(rest);
                }
            }
        }
    }
}

/// A list index: `0`, or digits without a zero before them (RFC 6901, section 4). One too large for a
/// number is still an index, past every list.
pub(crate) fn index(name: &str) -> Option<usize> {
    let digits = !name.is_empty() && name.bytes().all(|byte| byte.is_ascii_digit());
    (digits && (name == "0" || !name.starts_with('0'))).then(|| name.parse().unwrap_or(usize::MAX))
}

/// How many levels a value has below itself.
fn levels(value: &Value) -> usize {
    let below = |deepest: Option<usize>| deepest.map_or(0, |levels| levels + 1);
    match value {
        Value::Array(items) => below(items.iter().map(levels).max()),
        Value::Object(object) => below(object.values().map(levels).max()),
        _ => 0,
    }
}

#[derive(Debug, Clone)]
pub(crate) struct Data {
    root: Node,
}

impl Data {
    /// The data a surface starts with. The message that brings it has passed its own check.
    pub(crate) fn new(initial: Option<&Value>) -> Self {
        let empty = Node::Object(BTreeMap::new());
        Self {
            root: initial.map_or(empty, Node::from),
        }
    }

    pub(crate) fn value(&self) -> Value {
        self.root.value()
    }

    /// How many items the list at a path has. 0 for anything else.
    pub(crate) fn rows(&self, segments: &[String]) -> usize {
        match self.root.at(segments) {
            Some(Node::List { length, .. }) => *length,
            _ => 0,
        }
    }

    pub(crate) fn is_object(&self, segments: &[String]) -> bool {
        matches!(self.root.at(segments), Some(Node::Object(_)))
    }

    /// Writes a value, or deletes what is there for `null` and for no value. Deleting what is not there
    /// does nothing, whatever the path goes through.
    ///
    /// A null on the way counts as missing, and what is missing is made: a list where the next segment
    /// is an index, else an object. Nothing has changed when it is refused.
    pub(crate) fn set(
        &mut self,
        segments: &[String],
        value: Option<&Value>,
    ) -> Result<(), Refused> {
        let Some(value) = value.filter(|value| !value.is_null()) else {
            if segments.is_empty() {
                *self = Self::new(None);
            } else {
                self.root.remove(segments);
            }
            return Ok(());
        };
        if segments.len() + levels(value) > MAX_DEPTH {
            return Err(Refused::TooDeep);
        }
        self.takes(segments)?;
        self.root.put(segments, Node::from(value));
        Ok(())
    }

    /// Whether every step of a path can be taken or made.
    fn takes(&self, segments: &[String]) -> Result<(), Refused> {
        let mut there = Some(&self.root);
        for name in segments {
            let list = match there.filter(|node| !node.is_null()) {
                None => index(name).is_some(),
                Some(Node::List { .. }) => true,
                Some(Node::Object(_)) => false,
                Some(Node::Scalar(_)) => {
                    let says = "cannot be written: a value on the way is not an object or a list";
                    return Err(Refused::Path(says.to_owned()));
                }
            };
            if list {
                match index(name) {
                    None => {
                        let says =
                            format!("addresses a list with the non-numeric segment {name:?}");
                        return Err(Refused::Path(says));
                    }
                    Some(index) if index > MAX_LIST_INDEX => {
                        let says = format!("has a list index past {MAX_LIST_INDEX}, the largest");
                        return Err(Refused::Path(says));
                    }
                    Some(_) => {}
                }
            }
            there = there.and_then(|node| node.member(name));
        }
        Ok(())
    }
}

/// The length of the longest list in a value.
pub(crate) fn longest_list(value: &Value) -> usize {
    match value {
        Value::Array(items) => items.iter().map(longest_list).fold(items.len(), usize::max),
        Value::Object(object) => object.values().map(longest_list).max().unwrap_or(0),
        _ => 0,
    }
}

/// How long a list is at least once something is written at this place in it.
pub(crate) fn length_for(name: &str) -> usize {
    index(name)
        .filter(|index| *index <= MAX_LIST_INDEX)
        .map_or(0, |index| index + 1)
}
