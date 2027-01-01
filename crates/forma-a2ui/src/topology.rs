//! The tree of one surface: what names what, how deep it is and how much it draws.
//!
//! It gives the verdicts of `packages/a2ui/src/engine/topology.ts`, which the shared corpus holds. A
//! message is laid over the tree, judged, and taken out again if it is refused. It costs what it changes
//! and what is above that, not the size of the surface.

use std::collections::{BTreeMap, BTreeSet, HashMap, HashSet};
use std::sync::Arc;

use serde_json::Value;

use crate::catalog::{Catalog, ComponentEntry};
use crate::check::MAX_DEPTH;
use crate::data_model::{index, length_for, longest_list, Data};
use crate::evaluator::{Reference, MAX_PROBLEMS};
use crate::pointer::DataPath;
use crate::types::ErrorCode;
use crate::validate::ValidationConfig;

const ROOT: &str = "root";

/// The components a surface holds: those that were sent, and those that a component names.
pub(crate) const MAX_COMPONENTS: usize = 10_000;

/// The nodes a surface draws, with every row of every list counted.
pub(crate) const MAX_NODES: i64 = 10_000;

/// How many members of the data one component may stand in the rows of, by different ways from the root, and still
/// have them named, and how long the name of one may be.
#[cfg(all(feature = "conversation", feature = "agent"))]
const MAX_WAYS: usize = 8;
#[cfg(all(feature = "conversation", feature = "agent"))]
const MAX_MEMBER: usize = 64;

/// The members of the data in whose lists a component is drawn: see [`Tree::rows_of`].
#[cfg(all(feature = "conversation", feature = "agent"))]
pub(crate) type Rows = BTreeSet<Option<String>>;

/// What [`Tree::rows_of`] found of the components above, so that a surface is walked once.
#[cfg(all(feature = "conversation", feature = "agent"))]
pub(crate) type Ways = HashMap<String, Option<Rows>>;

/// Why the tree refuses a message, or what a run left open. The words are the browser engine's.
#[derive(Debug)]
pub(crate) struct Fault {
    pub(crate) code: ErrorCode,
    pub(crate) component_id: Option<String>,
    /// From the body of the message. Empty when nothing in it is the place.
    pub(crate) path: String,
    pub(crate) says: String,
}

/// A child as its parent names it.
#[derive(Debug, Clone, PartialEq, Eq)]
struct Child {
    id: String,
    /// The JSON Pointer to the id, from the parent.
    path: String,
    /// For a template, the list whose rows it is drawn for.
    list: Option<DataPath>,
}

impl From<Reference> for Child {
    fn from(reference: Reference) -> Self {
        let template = reference.template.as_deref();
        Self {
            // Data nests no deeper than the cap, so a path that goes on leads to nothing.
            list: template.map(|path| DataPath::new(path, MAX_DEPTH + 1)),
            id: reference.component_id,
            path: reference.path,
        }
    }
}

/// A component in its place.
#[derive(Debug, Clone)]
pub(crate) struct Placed {
    pub(crate) component: Value,
    catalog: Arc<Catalog>,
    children: Vec<Child>,
    /// The path of a call of `@index`, from the component.
    index_call: Option<String>,
}

impl Placed {
    pub(crate) fn new(
        component: Value,
        catalog: Arc<Catalog>,
        references: Vec<Reference>,
        index_call: Option<String>,
    ) -> Self {
        Self {
            component,
            catalog,
            children: references.into_iter().map(Child::from).collect(),
            index_call,
        }
    }

    #[cfg(all(feature = "conversation", feature = "agent"))]
    pub(crate) fn catalog(&self) -> &Arc<Catalog> {
        &self.catalog
    }

    fn kind(&self) -> &str {
        let kind = self.component.get("component").and_then(Value::as_str);
        kind.unwrap_or_default()
    }

    fn entry(&self) -> Option<&ComponentEntry> {
        self.catalog.components().get(self.kind())
    }

    /// Whether the tree is the same with one as with the other.
    fn sits_like(&self, other: &Self) -> bool {
        Arc::ptr_eq(&self.catalog, &other.catalog)
            && self.kind() == other.kind()
            && self.index_call == other.index_call
            && self.children == other.children
    }
}

/// How often a parent names a child.
#[derive(Debug, Clone, Copy, Default)]
struct Edge {
    /// As it is.
    plain: i64,
    /// Once for each row of a list.
    repeated: i64,
}

/// What a component draws, itself included.
#[derive(Debug, Clone, Default)]
struct Size {
    /// At least the levels below it. It grows with them at once, and shrinks when all are measured again.
    height: usize,
    /// First, how often `@index` is called outside a template. Then, at `n`, how many nodes are inside
    /// `n - 1` templates. So a list that grows changes no count.
    counts: Vec<i64>,
}

/// A child that has not arrived. The renderer keeps a place for it, so it counts as one node.
const PENDING: [i64; 2] = [0, 1];

impl Size {
    /// Adds what a child draws. A template puts everything one level further in.
    fn add(&mut self, child: &[i64], edge: Edge) {
        let mut at = |level: usize, count: i64| {
            if self.counts.len() <= level {
                self.counts.resize(level + 1, 0);
            }
            if let Some(sum) = self.counts.get_mut(level) {
                *sum = sum.saturating_add(count);
            }
        };
        for (level, count) in child.iter().enumerate() {
            at(level, edge.plain.saturating_mul(*count));
            if level > 0 && edge.repeated != 0 {
                at(level + 1, edge.repeated.saturating_mul(*count));
            }
        }
    }

    /// The nodes when no list has more than this many rows.
    fn nodes(&self, rows: usize) -> i64 {
        let rows = i64::try_from(rows).unwrap_or(i64::MAX);
        let levels = self.counts.iter().skip(1).rev();
        levels.fold(0, |sum, count| {
            sum.saturating_mul(rows).saturating_add(*count)
        })
    }

    /// The nodes, if no template is below it: then it always draws the same.
    fn fixed(&self) -> Option<i64> {
        match self.counts.as_slice() {
            [_, nodes] => Some(*nodes),
            _ => None,
        }
    }
}

/// Where each component of a message is in it.
type Places = HashMap<String, usize>;

#[derive(Debug, Clone, Default)]
pub(crate) struct Tree {
    placed: HashMap<String, Placed>,
    /// For each id that is named, who names it.
    parents: HashMap<String, BTreeMap<String, Edge>>,
    /// The ids that are named and have not arrived.
    missing: BTreeSet<String>,
    /// The components, apart from the root, that nothing names. There are no cycles, so the root
    /// reaches all others exactly when there are none.
    loose: BTreeSet<String>,
    /// What was sent since the last [`Tree::unresolved`], less what a later message left behind.
    sent: BTreeSet<String>,
    /// Every id that was sent or named, for the cap. A page keeps them all until the surface is deleted.
    ids: HashSet<String>,
    sizes: HashMap<String, Size>,
    /// No list in the data is longer than this.
    longest: usize,
}

impl Tree {
    pub(crate) fn new(data: Option<&Value>) -> Self {
        Self {
            longest: data.map_or(0, longest_list),
            ..Self::default()
        }
    }

    pub(crate) fn component(&self, id: &str) -> Option<&Placed> {
        self.placed.get(id)
    }

    pub(crate) fn component_ids(&self) -> impl Iterator<Item = &str> {
        self.placed.keys().map(String::as_str)
    }

    /// The components that the root reaches, by id: what a page draws. One that a later message left behind is not
    /// among them.
    pub(crate) fn drawn(&self) -> impl Iterator<Item = (String, &Value, &Arc<Catalog>)> {
        let reached = self.reach(vec![ROOT.to_owned()], true).into_iter();
        reached.filter_map(|id| {
            let placed = self.placed.get(&id)?;
            Some((id, &placed.component, &placed.catalog))
        })
    }

    /// Where the rows are that a component is drawn for, one for each way from the root: the member of the data that
    /// holds the list, which is the first name of its pointer, and `None` for a way through no list. A path without a
    /// first slash in the component goes on from such a row, so it stays in that member, or starts at the top.
    ///
    /// Only the member is kept, and no pointer: one answer may nest long lists, with very many components in their
    /// rows. `None` when there are more than [`MAX_WAYS`], when a name is longer than [`MAX_MEMBER`], for a list that
    /// is the whole data, and when the tree is not whole: then nobody can say.
    #[cfg(all(feature = "conversation", feature = "agent"))]
    pub(crate) fn rows_of(&self, id: &str, known: &mut Ways) -> Option<Rows> {
        self.ways(id, known, 0)
    }

    #[cfg(all(feature = "conversation", feature = "agent"))]
    fn ways(&self, id: &str, known: &mut Ways, depth: usize) -> Option<Rows> {
        if let Some(ways) = known.get(id) {
            return ways.clone();
        }
        if id == ROOT {
            return Some(Rows::from([None]));
        }
        // A tree that was judged is no deeper than the cap. One that is has no answer.
        let holders = self.parents.get(id).filter(|_| depth <= MAX_DEPTH)?;
        let mut ways = Some(Rows::new());
        for holder in holders.keys() {
            let around = self.ways(holder, known, depth + 1)?;
            let children = self.placed.get(holder).map(|placed| &placed.children);
            let named = children.into_iter().flatten();
            for child in named.filter(|child| child.id == id) {
                let Some(list) = &child.list else {
                    ways.iter_mut()
                        .for_each(|ways| ways.extend(around.iter().cloned()));
                    continue;
                };
                for row in &around {
                    let member = list.inside(row.as_slice()).into_iter().next();
                    match (member.filter(|name| name.len() <= MAX_MEMBER), &mut ways) {
                        (Some(member), Some(ways)) => drop(ways.insert(Some(member))),
                        _ => ways = None,
                    }
                }
            }
        }
        let ways = ways.filter(|ways| ways.len() <= MAX_WAYS);
        known.insert(id.to_owned(), ways.clone());
        ways
    }

    /// Takes the components of one message in, or says why not and is as it was. No id comes twice.
    pub(crate) fn accept(
        &mut self,
        incoming: Vec<(String, Placed)>,
        data: &Data,
        config: &ValidationConfig,
    ) -> Result<(), Fault> {
        let fresh = self.fresh_ids(&incoming)?;
        let places: Places = incoming
            .iter()
            .enumerate()
            .map(|(index, (id, _))| (id.clone(), index))
            .collect();

        let mut order = Vec::with_capacity(incoming.len());
        let mut changed = Vec::new();
        for (id, placed) in incoming {
            let same = self.placed.get(&id);
            let was = if same.is_some_and(|was| was.sits_like(&placed)) {
                self.placed.insert(id.clone(), placed)
            } else {
                changed.push(id.clone());
                self.put(&id, Some(placed))
            };
            order.push((id, was));
        }
        // The tree was right before, so it is as long as nothing in it changed.
        if !changed.is_empty() {
            match self.judge(&order, &changed, &places, data, config) {
                Ok(measured) => self.sizes.extend(measured),
                Err(fault) => {
                    for (id, was) in order {
                        self.put(&id, was);
                    }
                    return Err(fault);
                }
            }
        }

        // What a message takes out of the tree was in it, and so was what is below. No message can delete it.
        for (id, was) in &order {
            let named = |placed: &Placed| -> HashSet<String> {
                let ids = placed.children.iter();
                ids.map(|child| child.id.clone()).collect()
            };
            let before = was.as_ref().map(named).unwrap_or_default();
            let kept = self.placed.get(id).map(named).unwrap_or_default();
            for left in self.reach(before.difference(&kept).cloned().collect(), true) {
                self.sent.remove(&left);
            }
        }
        self.sent.extend(order.into_iter().map(|(id, _)| id));
        self.ids.extend(fresh);
        Ok(())
    }

    /// Refuses a write to the data whose rows could make the surface draw too much. Gives back the length
    /// of the longest list there is after it, for [`Tree::data_written`].
    pub(crate) fn check_rows(
        &self,
        segments: &[String],
        value: Option<&Value>,
        data: &Data,
    ) -> Result<usize, Fault> {
        // A delete makes no list longer and brings no row, so the surface draws no more than before.
        let Some(value) = value.filter(|value| !value.is_null()) else {
            return Ok(self.longest);
        };
        // A write past the end of a list makes it longer. One that brings no row cannot make the surface draw more.
        let brought = segments
            .iter()
            .map(|name| length_for(name))
            .fold(longest_list(value), usize::max);
        if brought == 0 {
            return Ok(self.longest);
        }
        let longest = self.longest.max(brought);
        let rows = |at: &[String]| {
            let parted = segments
                .iter()
                .enumerate()
                .find(|(depth, name)| at.get(*depth) != Some(*name));
            let Some((parted, name)) = parted else {
                // At or below the place that is written, the new value counts.
                let below = at.get(segments.len()..).unwrap_or_default();
                let list = below.iter().try_fold(value, |node, name| match node {
                    Value::Array(items) => items.get(index(name)?),
                    other => other.get(name),
                });
                return list?.as_array().map(Vec::len);
            };
            let grown = if parted == at.len() && !data.is_object(at) {
                length_for(name)
            } else {
                0
            };
            Some(data.rows(at).max(grown))
        };
        let count = Count {
            tree: self,
            measured: &HashMap::new(),
            rows: &|at| rows(at).unwrap_or(0),
            longest,
        };
        if let Err(id) = count.drawn() {
            return Err(too_many(&id, "/value".to_owned()));
        }
        Ok(longest)
    }

    pub(crate) fn data_written(&mut self, longest: usize) {
        self.longest = longest;
    }

    /// Whether there is a component that the root does not reach. Only a cycle, which no message may bring, would
    /// hide one.
    #[cfg(feature = "agui")]
    pub(crate) fn leaves_out(&self) -> bool {
        self.placed.contains_key(ROOT) && !self.loose.is_empty()
    }

    /// What a run left open: no root, children that did not come, and the components sent since the last
    /// call that the root does not reach.
    pub(crate) fn unresolved(&mut self) -> Vec<Fault> {
        let sent = std::mem::take(&mut self.sent);
        let open = |component_id: &str, says: String| Fault {
            code: ErrorCode::IntegrityError,
            component_id: Some(component_id.to_owned()),
            path: String::new(),
            says,
        };
        let mut found = Vec::new();
        let rooted = self.placed.contains_key(ROOT);
        if !rooted && !self.placed.is_empty() {
            found.push(open(ROOT, no_root()));
        }
        let missing = self.missing.iter();
        let holders: BTreeSet<&String> = missing
            .filter_map(|id| self.parents.get(id))
            .flat_map(BTreeMap::keys)
            .collect();
        for id in &holders {
            found.push(open(id, dangling(id, &self.missing_from(id))));
        }
        // Without a root nothing is reached, and that was said.
        if rooted && !self.loose.is_empty() {
            let reached = self.reach(vec![ROOT.to_owned()], true);
            let lost = sent.difference(&reached);
            found.extend(lost.map(|id| open(id, unreachable(id))));
        }
        found.truncate(MAX_PROBLEMS);
        found
    }

    /// The ids a message brings that the surface did not know, sent or named, or that they are too many.
    fn fresh_ids(&self, incoming: &[(String, Placed)]) -> Result<HashSet<String>, Fault> {
        let mut fresh = HashSet::new();
        for (id, placed) in incoming {
            let named = placed.children.iter().map(|child| &child.id);
            for id in std::iter::once(id).chain(named) {
                if !self.ids.contains(id) && !fresh.contains(id) {
                    fresh.insert(id.clone());
                }
            }
        }
        if self.ids.len() + fresh.len() <= MAX_COMPONENTS {
            return Ok(fresh);
        }
        Err(Fault {
            code: ErrorCode::IntegrityError,
            component_id: None,
            path: "/components".to_owned(),
            says: format!("The surface would hold more than {MAX_COMPONENTS} components."),
        })
    }

    /// Puts a component in its place, or takes it out, and gives back the one that was there.
    fn put(&mut self, id: &str, placed: Option<Placed>) -> Option<Placed> {
        let mut touched = BTreeSet::from([id.to_owned()]);
        for child in placed.iter().flat_map(|placed| &placed.children) {
            touched.insert(child.id.clone());
        }
        let was = match placed {
            Some(placed) => self.placed.insert(id.to_owned(), placed),
            None => self.placed.remove(id),
        };
        for child in was.iter().flat_map(|was| &was.children) {
            let child = &child.id;
            if let Some(holders) = self.parents.get_mut(child) {
                holders.remove(id);
                if holders.is_empty() {
                    self.parents.remove(child);
                }
            }
            touched.insert(child.clone());
        }
        for child in self.placed.get(id).iter().flat_map(|now| &now.children) {
            let holders = self.parents.entry(child.id.clone());
            let edge = holders.or_default().entry(id.to_owned()).or_default();
            if child.list.is_some() {
                edge.repeated += 1;
            } else {
                edge.plain += 1;
            }
        }
        for id in touched {
            let named = self.parents.contains_key(&id);
            let here = self.placed.contains_key(&id);
            if named && !here {
                self.missing.insert(id);
            } else {
                self.missing.remove(&id);
                if here && !named && id != ROOT {
                    self.loose.insert(id);
                } else {
                    self.loose.remove(&id);
                }
            }
        }
        was
    }

    /// The components under some ids, those included.
    fn reach(&self, mut ids: Vec<String>, through_templates: bool) -> BTreeSet<String> {
        let mut reached = BTreeSet::new();
        while let Some(id) = ids.pop() {
            let Some(placed) = self.placed.get(&id) else {
                continue;
            };
            if !reached.insert(id) {
                continue;
            }
            let children = placed.children.iter();
            let children = children.filter(|child| through_templates || child.list.is_none());
            ids.extend(children.map(|child| child.id.clone()));
        }
        reached
    }

    fn missing_from(&self, id: &str) -> Vec<&Child> {
        let children = self.placed.get(id).map(|placed| &placed.children);
        let children = children.into_iter().flatten();
        children
            .filter(|child| self.missing.contains(&child.id))
            .collect()
    }

    /// Every rule about the tree as a whole, with the message in it. The new sizes, if it may stay.
    fn judge(
        &self,
        incoming: &[(String, Option<Placed>)],
        changed: &[String],
        places: &Places,
        data: &Data,
        config: &ValidationConfig,
    ) -> Result<HashMap<String, Size>, Fault> {
        for id in changed {
            self.check_composition(id, places)?;
        }
        if !config.allow_missing_root && !self.placed.contains_key(ROOT) {
            return Err(refused(ErrorCode::IntegrityError, places, ROOT, no_root()));
        }
        if !config.allow_dangling_references {
            self.check_references(incoming, places)?;
        }

        let measured = self.measure(changed, places, false)?;
        let count = Count {
            tree: self,
            measured: &measured,
            rows: &|at| data.rows(at),
            longest: self.longest,
        };
        count
            .drawn()
            .map_err(|id| too_many(&id, "/components".to_owned()))?;

        // `@index` is the number of a row, so a component that calls it may be reached only through a template.
        let root = count.size(ROOT).and_then(|size| size.counts.first());
        if root.is_some_and(|calls| *calls != 0) {
            for id in self.reach(vec![ROOT.to_owned()], false) {
                let call = self.placed.get(&id).and_then(|it| it.index_call.as_ref());
                if let Some(call) = call {
                    return Err(Fault {
                        code: ErrorCode::ValidationFailed,
                        path: place(places, &id, call).unwrap_or_else(|| "/components".to_owned()),
                        says: format!("@index function can only be evaluated inside a collection template iteration scope. Component '{id}' can be reached outside one."),
                        component_id: Some(id),
                    });
                }
            }
        }

        if !config.allow_orphan_components && !config.allow_missing_root {
            let mut own = incoming.iter().map(|(id, _)| id);
            let lost = own.find(|id| self.loose.contains(*id));
            if let Some(id) = lost.or_else(|| self.loose.first()) {
                return Err(refused(
                    ErrorCode::IntegrityError,
                    places,
                    id,
                    unreachable(id),
                ));
            }
        }
        Ok(measured)
    }

    /// `allowedParents` and `allowedChildren`, for every pair a component is part of.
    fn check_composition(&self, id: &str, places: &Places) -> Result<(), Fault> {
        let Some(placed) = self.placed.get(id) else {
            return Ok(());
        };
        if id == ROOT {
            check_pair(("Surface", None), (id, placed), places)?;
        }
        for parent in self.parents.get(id).into_iter().flat_map(BTreeMap::keys) {
            let holder = self.placed.get(parent);
            check_pair((parent, holder), (id, placed), places)?;
        }
        for Child { id: child_id, .. } in &placed.children {
            if let Some(child) = self.placed.get(child_id) {
                check_pair((id, Some(placed)), (child_id, child), places)?;
            }
        }
        Ok(())
    }

    /// Whether every child that is named is there. It points at one that this message names, if there is one.
    fn check_references(
        &self,
        incoming: &[(String, Option<Placed>)],
        places: &Places,
    ) -> Result<(), Fault> {
        let Some(absent) = self.missing.first() else {
            return Ok(());
        };
        let own = incoming.iter().map(|(id, _)| id);
        let before = self.parents.get(absent).into_iter();
        let mut holders = own.chain(before.flat_map(BTreeMap::keys));
        let found = holders.find_map(|id| {
            let missing = self.missing_from(id);
            let first = missing.first()?;
            Some(Fault {
                code: ErrorCode::IntegrityError,
                path: place(places, id, &first.path).unwrap_or_else(|| "/components".to_owned()),
                says: dangling(id, &missing),
                component_id: Some(id.clone()),
            })
        });
        found.map_or(Ok(()), Err)
    }

    /// The new sizes of the changed components and of everything above them, or of all when `all` is set.
    /// Every cycle that a message closes goes through a component it brings.
    fn measure(
        &self,
        changed: &[String],
        places: &Places,
        all: bool,
    ) -> Result<HashMap<String, Size>, Fault> {
        let mut ids: Vec<&str> = changed.iter().map(String::as_str).collect();
        if all {
            // In a fixed order, so that one mistake always gets one report.
            ids = self.placed.keys().map(String::as_str).collect();
            ids.sort_unstable();
        }
        let mut way = Way {
            tree: self,
            places,
            order: Vec::new(),
            open: HashMap::new(),
        };
        for id in &ids {
            way.climb(id, 0)?;
        }

        let again: HashSet<&str> = ids.into_iter().collect();
        let mut measured: HashMap<String, Size> = HashMap::new();
        // What its children add to a component that did not change itself.
        let mut gained: HashMap<&str, Size> = HashMap::new();
        for id in way.order.into_iter().rev() {
            let was = self.sizes.get(id).filter(|_| !all);
            let mut size = gained.remove(id).unwrap_or_default();
            match was.filter(|_| !again.contains(id)) {
                Some(was) => {
                    size.height = size.height.max(was.height);
                    size.add(&was.counts, ONCE);
                }
                None => {
                    let Some(placed) = self.placed.get(id) else {
                        continue;
                    };
                    size = Size {
                        height: 0,
                        counts: vec![i64::from(placed.index_call.is_some()), 1],
                    };
                    for child in &placed.children {
                        let known = self.sizes.get(&child.id).filter(|_| !all);
                        let edge = if child.list.is_some() { EACH_ROW } else { ONCE };
                        if let Some(below) = measured.get(&child.id).or(known) {
                            size.height = size.height.max(below.height + 1);
                            size.add(&below.counts, edge);
                        } else {
                            size.add(&PENDING, edge);
                        }
                    }
                }
            }
            if size.height > MAX_DEPTH {
                if all {
                    return Err(too_deep(places, id));
                }
                // The bound may be higher than the tree is.
                return self.measure(changed, places, true);
            }
            // Also with one row in each list: one without rows counts as much. It keeps the numbers small,
            // whatever multiplies here.
            if size.nodes(1) > MAX_NODES {
                let path = place(places, id, "").unwrap_or_else(|| "/components".to_owned());
                return Err(too_many(id, path));
            }
            // What it draws more than before, or less. Before it arrived it was pending.
            let mut more = Size {
                height: 0,
                counts: size.counts.clone(),
            };
            more.add(was.map_or(&PENDING, |was| was.counts.as_slice()), LESS);
            for (parent, edge) in self.parents.get(id).into_iter().flatten() {
                let gain = gained.entry(parent).or_default();
                gain.height = gain.height.max(size.height + 1);
                gain.add(&more.counts, *edge);
            }
            measured.insert(id.to_owned(), size);
        }
        Ok(measured)
    }
}

const ONCE: Edge = Edge {
    plain: 1,
    repeated: 0,
};
const EACH_ROW: Edge = Edge {
    plain: 0,
    repeated: 1,
};
const LESS: Edge = Edge {
    plain: -1,
    repeated: 0,
};

/// The way up from the components that changed.
struct Way<'a> {
    tree: &'a Tree,
    places: &'a Places,
    /// Parents before their children.
    order: Vec<&'a str>,
    /// Whether the climb from an id is still going on.
    open: HashMap<&'a str, bool>,
}

impl<'a> Way<'a> {
    /// A longer way up than the cap is refused, so this never goes deep.
    fn climb(&mut self, id: &'a str, depth: usize) -> Result<(), Fault> {
        let holders = self.tree.parents.get(id);
        match self.open.get(id) {
            Some(true) => {
                let itself = holders.is_some_and(|holders| holders.contains_key(id));
                let kind = if itself {
                    "Self-reference detected"
                } else {
                    "Circular component reference"
                };
                let says = format!("Circular reference detected. {kind}: '{id}' is inside itself.");
                let code = ErrorCode::RecursionLimitExceeded;
                return Err(refused(code, self.places, id, says));
            }
            Some(false) => return Ok(()),
            None => {}
        }
        if depth > MAX_DEPTH {
            return Err(too_deep(self.places, id));
        }
        self.open.insert(id, true);
        for parent in holders.into_iter().flat_map(BTreeMap::keys) {
            self.climb(parent, depth + 1)?;
        }
        self.open.insert(id, false);
        self.order.push(id);
        Ok(())
    }
}

/// Counts the nodes a surface draws, with a row for each item of a list.
struct Count<'a> {
    tree: &'a Tree,
    /// Sizes that are not in the tree yet.
    measured: &'a HashMap<String, Size>,
    rows: &'a dyn Fn(&[String]) -> usize,
    longest: usize,
}

impl Count<'_> {
    fn size(&self, id: &str) -> Option<&Size> {
        self.measured.get(id).or_else(|| self.tree.sizes.get(id))
    }

    /// Only a surface that could draw too much is walked. The error is the component that is one too many.
    fn drawn(&self) -> Result<(), String> {
        let most = self.size(ROOT).map_or(0, |size| size.nodes(self.longest));
        if most <= MAX_NODES {
            return Ok(());
        }
        self.draw(ROOT, &[], &mut { MAX_NODES })
    }

    /// The tree holds no cycle and is no deeper than the cap, so this ends and never goes deep.
    fn draw(&self, id: &str, item: &[String], left: &mut i64) -> Result<(), String> {
        let Some(placed) = self.tree.placed.get(id) else {
            return spend(1, id, left);
        };
        if let Some(nodes) = self.size(id).and_then(Size::fixed) {
            return spend(nodes, id, left);
        }
        spend(1, id, left)?;
        for child in &placed.children {
            let Some(list) = &child.list else {
                self.draw(&child.id, item, left)?;
                continue;
            };
            let mut at = list.inside(item);
            let rows = (self.rows)(&at);
            if rows == 0 {
                // The renderer keeps a place for a list without rows too, and to look at it takes time.
                spend(1, id, left)?;
            }
            for row in 0..rows {
                at.push(row.to_string());
                self.draw(&child.id, &at, left)?;
                at.pop();
            }
        }
        Ok(())
    }
}

fn spend(nodes: i64, id: &str, left: &mut i64) -> Result<(), String> {
    *left = left.saturating_sub(nodes);
    if *left < 0 {
        return Err(id.to_owned());
    }
    Ok(())
}

/// `allowedParents` and `allowedChildren`, for one child in one parent. The parent of the root is the
/// surface, which is no component. An empty list allows all, as upstream reads it.
fn check_pair(
    (parent_id, parent): (&str, Option<&Placed>),
    (child_id, child): (&str, &Placed),
    places: &Places,
) -> Result<(), Fault> {
    let refuses = |allowed: Option<&Vec<String>>, kind: &str| {
        allowed.is_some_and(|allowed| !allowed.is_empty() && !allowed.iter().any(|it| it == kind))
    };
    let parent_kind = parent.map_or("Surface", Placed::kind);
    let parents = child.entry().and_then(|it| it.allowed_parents.as_ref());
    let children = parent.and_then(Placed::entry);
    let children = children.and_then(|it| it.allowed_children.as_ref());

    // The standard names the child's own place for the first code, and its place in the parent for the second.
    let here = || place(places, child_id, "");
    let in_parent = || {
        let mut children = parent?.children.iter();
        let child = children.find(|child| child.id == child_id)?;
        place(places, parent_id, &child.path)
    };
    let (code, path) = if refuses(parents, parent_kind) {
        (ErrorCode::UnallowedParent, here().or_else(in_parent))
    } else if refuses(children, child.kind()) {
        (ErrorCode::UnallowedChild, in_parent().or_else(here))
    } else {
        return Ok(());
    };
    Err(Fault {
        code,
        component_id: Some(child_id.to_owned()),
        path: path.unwrap_or_else(|| "/components".to_owned()),
        says: format!(
            "Component '{child_id}' ({}) may not be inside '{parent_id}' ({parent_kind}).",
            child.kind()
        ),
    })
}

/// The place of a component in the message, or of something inside it.
fn place(places: &Places, id: &str, inside: &str) -> Option<String> {
    let index = places.get(id)?;
    Some(format!("/components/{index}{inside}"))
}

fn refused(code: ErrorCode, places: &Places, id: &str, says: String) -> Fault {
    Fault {
        code,
        component_id: Some(id.to_owned()),
        path: place(places, id, "").unwrap_or_else(|| "/components".to_owned()),
        says,
    }
}

fn too_deep(places: &Places, id: &str) -> Fault {
    let code = ErrorCode::RecursionLimitExceeded;
    let says = format!("Global recursion limit exceeded: the components nest too deep at '{id}'.");
    refused(code, places, id, says)
}

fn too_many(id: &str, path: String) -> Fault {
    Fault {
        code: ErrorCode::RecursionLimitExceeded,
        component_id: Some(id.to_owned()),
        path,
        says: format!("The surface would draw more than {MAX_NODES} nodes."),
    }
}

fn no_root() -> String {
    format!("Missing root component: no component has the id '{ROOT}'.")
}

fn unreachable(id: &str) -> String {
    format!("Component '{id}' is not reachable from '{ROOT}'.")
}

/// The first ten of the children that are not there, each with its place as upstream writes it: `tabs[0].child`.
fn dangling(id: &str, children: &[&Child]) -> String {
    let children = children.iter().take(10).map(|child| {
        let mut field = String::new();
        for name in child.path.split('/').skip(1) {
            if name.bytes().all(|byte| byte.is_ascii_digit()) {
                field.push_str(&format!("[{name}]"));
            } else {
                if !field.is_empty() {
                    field.push('.');
                }
                field.push_str(name);
            }
        }
        format!("'{}' in field '{field}'", child.id)
    });
    let children: Vec<String> = children.collect();
    format!(
        "Dangling reference: component '{id}' references non-existent component {}.",
        children.join(", ")
    )
}
