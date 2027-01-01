//! Changes an input in small ways that keep it close to a real one, and runs a target on many of them.
//!
//! libFuzzer takes [`mutate`] as its mutator, and the tests of the two crates call [`campaign`], so both look
//! at the same kind of input. A change at random bytes almost never leaves JSON, so JSON is changed as a tree.

use std::cell::RefCell;
use std::panic::{catch_unwind, set_hook, take_hook, AssertUnwindSafe};
use std::sync::Once;
use std::time::{Duration, Instant};

use serde_json::{json, Map, Value};

/// The longest input. The caps of `docs/design/agent-ui/SECURITY.md` that lie above it have tests of their own.
pub const MAX_INPUT: usize = 65_536;

/// Texts that parsers read in a way of their own.
const TEXTS: &[&str] = &[
    "",
    "/",
    ".",
    "~",
    "~0",
    "~1",
    "~01",
    "~2",
    "-",
    "0",
    "00",
    "1",
    "10000",
    "10001",
    "18446744073709551616",
    "/0",
    "/1/x",
    "/-",
    "//",
    "/a~1b",
    "__proto__",
    "constructor",
    "prototype",
    "/__proto__/x",
    "/constructor",
    "@path",
    "@call",
    "@index",
    "@@path",
    "root",
    "s",
    "id",
    "component",
    "1.0",
    "true",
    "null",
    "é",
    "\u{1F600}",
    "\u{0}",
    "\u{2028}",
    "\n\n",
    "data: x",
    "${/a}",
    "${",
    "\\${",
    "}",
    "'",
    "javascript:alert(1)",
    "(a+)+$",
];

/// Pieces of a pattern.
const PIECES: &[&str] = &[
    "(",
    ")",
    "(?:",
    "(?=",
    "(?!",
    "|",
    "*",
    "+",
    "?",
    "*?",
    "{0}",
    "{2}",
    "{1,}",
    "{0,65}",
    "[",
    "]",
    "[^a]",
    "[a-c]",
    "\\d",
    "\\w",
    "\\s",
    "\\b",
    "\\B",
    "\\",
    "\\u{1F600}",
    "\\ud83d",
    "\\x61",
    "^",
    "$",
    ".",
    "a",
    "-",
    "\u{1F600}",
];

/// Numbers from a seed: xorshift, so a run can be repeated.
pub struct Random(u64);

impl Random {
    pub fn new(seed: u64) -> Self {
        Self(seed.wrapping_mul(0x9E37_79B9_7F4A_7C15) | 1)
    }

    /// A number below `end`, or 0.
    pub fn below(&mut self, end: usize) -> usize {
        self.0 ^= self.0 << 13;
        self.0 ^= self.0 >> 7;
        self.0 ^= self.0 << 17;
        // The low bits of a number of 64 are more than enough for a place in a list.
        (self.0 >> 16) as usize % end.max(1)
    }

    fn one_of<'a, T>(&mut self, list: &'a [T]) -> &'a T {
        &list[self.below(list.len())]
    }
}

/// Another input that is close to `input`. `other` gives parts to put in.
pub fn mutate(input: &[u8], other: &[u8], random: &mut Random) -> Vec<u8> {
    if random.below(16) == 0 && !input.is_empty() {
        // Often no character any more.
        let mut bytes = input.to_vec();
        let place = random.below(bytes.len());
        bytes[place] = u8::try_from(random.below(256)).unwrap_or_default();
        return bytes;
    }
    let changes = 1 + random.below(4);
    if let Ok(mut value) = serde_json::from_slice::<Value>(input) {
        let other = serde_json::from_slice(other).unwrap_or(Value::Null);
        if value.is_object() || value.is_array() {
            let whole = value.clone();
            for _ in 0..changes {
                change(&mut value, &whole, &other, random);
            }
            return value.to_string().into_bytes();
        }
    }
    let mut text = String::from_utf8_lossy(input).into_owned();
    for _ in 0..changes {
        text = changed_text(&text, random);
    }
    text.into_bytes()
}

/// Every value inside, by its place in one walk.
fn count(value: &Value) -> usize {
    1 + match value {
        Value::Array(items) => items.iter().map(count).sum(),
        Value::Object(object) => object.values().map(count).sum(),
        _ => 0,
    }
}

fn at(value: &mut Value, place: usize) -> &mut Value {
    if place == 0 {
        return value;
    }
    let mut left = place - 1;
    let members: Vec<&mut Value> = match value {
        Value::Array(items) => items.iter_mut().collect(),
        Value::Object(object) => object.values_mut().collect(),
        _ => Vec::new(),
    };
    for member in members {
        let size = count(member);
        if left < size {
            return at(member, left);
        }
        left -= size;
    }
    unreachable!("a place is below the count")
}

fn some_part(value: &Value, random: &mut Random) -> Value {
    let place = random.below(count(value));
    at(&mut value.clone(), place).clone()
}

fn change(value: &mut Value, whole: &Value, other: &Value, random: &mut Random) {
    let place = random.below(count(value));
    let target = at(value, place);
    match random.below(12) {
        0 | 1 => *target = odd(random),
        2 | 3 => *target = some_part(whole, random),
        4 => *target = some_part(other, random),
        _ => match target {
            Value::Object(object) => change_members(object, whole, random),
            Value::Array(items) => change_items(items, whole, random),
            Value::String(text) => *text = changed_text(text, random),
            Value::Number(number) => {
                let near = number.as_f64().unwrap_or_default();
                let numbers = [near + 1.0, near - 1.0, -near, near / 2.0, near * 1e300];
                *target = json!(random.one_of(&numbers));
            }
            Value::Bool(flag) => *flag = !*flag,
            Value::Null => *target = odd(random),
        },
    }
}

fn some_name(whole: &Value, random: &mut Random) -> String {
    match some_part(whole, random) {
        Value::Object(object) if !object.is_empty() => {
            let place = random.below(object.len());
            object.keys().nth(place).cloned().unwrap_or_default()
        }
        Value::String(text) if random.below(2) == 0 => text,
        _ => (*random.one_of(TEXTS)).to_owned(),
    }
}

fn change_members(object: &mut Map<String, Value>, whole: &Value, random: &mut Random) {
    let place = random.below(object.len());
    let name = object.keys().nth(place).cloned();
    match (random.below(4), name) {
        (0, Some(name)) => {
            object.remove(&name);
        }
        (1, Some(name)) => {
            if let Some(member) = object.remove(&name) {
                object.insert(some_name(whole, random), member);
            }
        }
        (2, _) => {
            object.insert(some_name(whole, random), odd(random));
        }
        _ => {
            object.insert(some_name(whole, random), some_part(whole, random));
        }
    }
}

fn change_items(items: &mut Vec<Value>, whole: &Value, random: &mut Random) {
    let place = random.below(items.len());
    match random.below(4) {
        0 if !items.is_empty() => {
            items.remove(place);
        }
        1 if !items.is_empty() => {
            let item = items[place].clone();
            items.insert(random.below(items.len()), item);
        }
        2 if !items.is_empty() => {
            let with = random.below(items.len());
            items.swap(place, with);
        }
        _ => items.insert(place, some_part(whole, random)),
    }
}

fn odd(random: &mut Random) -> Value {
    match random.below(12) {
        0 => Value::Null,
        1 => json!(random.below(2) == 0),
        2 => json!({}),
        3 => json!([]),
        4 => json!({ "@path": random.one_of(TEXTS) }),
        5 => json!({ "@call": "formatString", "args": { "value": random.one_of(TEXTS) } }),
        6 => {
            let numbers = [
                0.0,
                -0.0,
                1.0,
                -1.0,
                0.5,
                1e21,
                1e308,
                9_007_199_254_740_993.0,
            ];
            json!(random.one_of(&numbers))
        }
        7 => {
            // Around the two caps on depth, 50 and 64.
            let levels = 45 + random.below(22);
            (0..levels).fold(json!(1), |inside, _| json!([inside]))
        }
        8 => json!("x".repeat(random.below(2_000))),
        9 => json!({ "componentId": "root", "path": random.one_of(TEXTS) }),
        _ => json!(random.one_of(TEXTS)),
    }
}

fn changed_text(text: &str, random: &mut Random) -> String {
    let characters: Vec<char> = text.chars().collect();
    let from = random.below(characters.len() + 1);
    let to = (from + random.below(4)).min(characters.len());
    let put = match random.below(6) {
        0 => String::new(),
        1 => characters[from..to].iter().collect::<String>().repeat(2),
        2 => char::from_u32(u32::try_from(random.below(0x300)).unwrap_or_default())
            .unwrap_or('a')
            .to_string(),
        3 | 4 => (*random.one_of(PIECES)).to_owned(),
        _ => (*random.one_of(TEXTS)).to_owned(),
    };
    let to = if random.below(2) == 0 { from } else { to };
    let (before, after) = (characters[..from].iter(), characters[to..].iter());
    before
        .copied()
        .chain(put.chars())
        .chain(after.copied())
        .collect()
}

thread_local! {
    /// Where the last panic of a target came from and what it said. `None` outside a campaign.
    static FAILURE: RefCell<Option<(String, String)>> = const { RefCell::new(None) };
}

/// Runs a target. Gives its answer, or the place and the words of its panic, which nobody else hears.
fn run(target: &impl Fn(&[u8]) -> bool, input: &[u8]) -> Result<bool, (String, String)> {
    static HOOK: Once = Once::new();
    HOOK.call_once(|| {
        let others = take_hook();
        set_hook(Box::new(move |panic| {
            let is_ours = FAILURE.with_borrow_mut(|failure| {
                failure.as_mut().map(|failure| {
                    failure.0 = panic
                        .location()
                        .map(ToString::to_string)
                        .unwrap_or_default();
                    failure.1 = panic.to_string();
                })
            });
            if is_ours.is_none() {
                others(panic);
            }
        }));
    });
    FAILURE.set(Some(Default::default()));
    let begin = Instant::now();
    let answer = catch_unwind(AssertUnwindSafe(|| {
        let taken = target(input);
        // As libFuzzer's `-timeout`. The largest input takes a tenth of a second.
        assert!(
            begin.elapsed() < Duration::from_secs(10),
            "it takes too long"
        );
        taken
    }));
    let failure = FAILURE.take().unwrap_or_default();
    // A runtime catches the panic of a task, and the target would go on as if nothing had been.
    answer.ok().filter(|_| failure.1.is_empty()).ok_or(failure)
}

/// How long one target runs in a test: `FUZZ_SECONDS`, or a moment.
fn time() -> Duration {
    let seconds = std::env::var("FUZZ_SECONDS").ok();
    Duration::from_secs(seconds.and_then(|text| text.parse().ok()).unwrap_or(2))
}

/// A run says nothing without so many inputs of each kind, those that are taken and those that are refused.
const ENOUGH: usize = 20;

/// Runs `target` on every seed and then on changed ones until the time is over. A slow machine takes longer,
/// until it has seen enough. The target gives whether the input was taken, and panics when a property does not
/// hold. Then the input is made small and written out.
///
/// The seed of the run is `FUZZ_SEED`, or always the same one. The message names it.
pub fn campaign(name: &str, seeds: &[Vec<u8>], target: impl Fn(&[u8]) -> bool) {
    let seed = std::env::var("FUZZ_SEED").ok();
    let seed = seed.and_then(|text| text.parse().ok()).unwrap_or(532);
    let mut random = Random::new(seed);
    let mut answers = [0_usize; 2];
    // What changed inputs change again. It grows, so that some are far from their seed.
    let mut pool = seeds.to_vec();
    let end = Instant::now() + time();
    let mut next = 0;
    let is_over = |[refused, taken]: [usize; 2]| {
        let now = Instant::now();
        now >= end && (refused.min(taken) >= ENOUGH || now >= end + Duration::from_secs(60))
    };
    while next < seeds.len() || !is_over(answers) {
        let input = match seeds.get(next) {
            Some(seed) => seed.clone(),
            None => {
                let (one, other) = (random.below(pool.len()), random.below(pool.len()));
                mutate(&pool[one], &pool[other], &mut random)
            }
        };
        next += 1;
        if input.len() > MAX_INPUT {
            continue;
        }
        let taken = run(&target, &input).unwrap_or_else(|(place, _)| {
            let fails = |input: &[u8]| run(&target, input).is_err_and(|failure| failure.0 == place);
            let small = smaller(input.clone(), fails);
            let says = run(&target, &small).err().unwrap_or_default().1;
            panic!(
                "{name}: {says}\nwith FUZZ_SEED={seed}, for {}",
                shown(&small)
            );
        });
        answers[usize::from(taken)] += 1;
        // What was refused leads nowhere new most of the time.
        if taken && next > seeds.len() {
            if pool.len() < 4 * seeds.len() + 64 {
                pool.push(input);
            } else {
                let place = seeds.len() + random.below(pool.len() - seeds.len());
                pool[place] = input;
            }
        }
    }
    let [refused, taken] = answers;
    assert!(
        refused.min(taken) >= ENOUGH,
        "{name}: {taken} taken, {refused} refused"
    );
}

/// The input as Rust writes it, with every byte of one that is no text.
fn shown(input: &[u8]) -> String {
    match std::str::from_utf8(input) {
        Ok(text) => format!("{text:?}"),
        Err(_) => format!("b\"{}\"", input.escape_ascii()),
    }
}

/// Takes away what `fails` does not need.
fn smaller(mut input: Vec<u8>, fails: impl Fn(&[u8]) -> bool) -> Vec<u8> {
    // Each round asks about every value once, so a large input ends early.
    let end = Instant::now() + Duration::from_secs(60);
    loop {
        let before = input.len();
        if let Ok(value) = serde_json::from_slice::<Value>(&input) {
            let mut place = count(&value);
            while place > 0 && Instant::now() < end {
                place -= 1;
                let Ok(value) = serde_json::from_slice::<Value>(&input) else {
                    break;
                };
                if place >= count(&value) {
                    continue;
                }
                for without in without(&value, place) {
                    if Instant::now() >= end {
                        break;
                    }
                    let without = without.to_string().into_bytes();
                    if without.len() < input.len() && fails(&without) {
                        input = without;
                        break;
                    }
                }
            }
        } else if let Ok(text) = String::from_utf8(input.clone()) {
            let characters: Vec<char> = text.chars().collect();
            for place in 0..characters.len() {
                let mut without = characters.clone();
                without.remove(place);
                let without = without.into_iter().collect::<String>().into_bytes();
                if fails(&without) {
                    input = without;
                    break;
                }
            }
        }
        if input.len() == before || Instant::now() >= end {
            return input;
        }
    }
}

/// The value with less at this place: a member gone, or something plain instead.
fn without(value: &Value, place: usize) -> Vec<Value> {
    let mut found = Vec::new();
    let mut inside = value.clone();
    match at(&mut inside, place).clone() {
        Value::Object(object) => {
            for name in object.keys() {
                let mut less = object.clone();
                less.remove(name);
                found.push(Value::Object(less));
            }
        }
        Value::Array(items) => {
            for index in 0..items.len() {
                let mut less = items.clone();
                less.remove(index);
                found.push(Value::Array(less));
            }
        }
        Value::String(text) if text.chars().count() > 1 => {
            let half = text.chars().count() / 2;
            found.push(json!(text.chars().take(half).collect::<String>()));
            found.push(json!(text.chars().skip(half).collect::<String>()));
        }
        _ => {}
    }
    let put = |less: Value| {
        let mut whole = value.clone();
        *at(&mut whole, place) = less;
        whole
    };
    found.into_iter().map(put).collect()
}
