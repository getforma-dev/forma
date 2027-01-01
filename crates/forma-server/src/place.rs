//! A place: one empty element of a compiled page that a handler fills with reviewed markup.
//!
//! The page's author writes `<div data-forma-place="orders"></div>` outside every island, and
//! [`RenderCtx::with_place`](crate::RenderCtx::with_place) names what goes into it. The element is looked for in the
//! markup that the walker wrote, as the outlet of native navigation is: found once and in that exact shape, or the
//! page is an error.
//!
//! The walker escapes every `<` of a text and of an attribute value, and writes a value in double quotes. So a `<`
//! in its output starts a tag or a comment and nothing else. That is all this reader relies on.

use crate::RawHtml;

/// What a handler gave for a place. A type of its own, so that no function here returns a `RawHtml`: the search
/// for the one constructor of reviewed markup stays a search for one name.
#[derive(Debug, Clone)]
pub(crate) struct Given {
    pub(crate) place: String,
    pub(crate) html: RawHtml,
}

/// Why a place was not filled: its name, and one sentence.
#[derive(Debug, PartialEq, Eq)]
pub(crate) struct PlaceProblem {
    pub(crate) place: String,
    pub(crate) message: &'static str,
}

const ATTRIBUTE: &str = "data-forma-place";
const ISLAND: &str = "data-forma-island";
const VOID: [&str; 14] = [
    "area", "base", "br", "col", "embed", "hr", "img", "input", "link", "meta", "param", "source",
    "track", "wbr",
];

const NOT_A_NAME: &str =
    "the name of a place is 1 to 128 of a-z, A-Z, 0-9, - and _, and starts with a letter";
const MISSING: &str =
    "the page has no such place: write <div data-forma-place=\"NAME\"></div> outside every island";
const REPEATED: &str = "the page has more than one place of this name";
const SHAPE: &str =
    "a place is one empty div with no other attribute, outside every island: <div data-forma-place=\"NAME\"></div>";
const UNREADABLE: &str = "the markup of the page cannot be read for its places";

/// The same grammar as the name of an outlet.
fn is_name(name: &str) -> bool {
    name.len() <= 128
        && name.bytes().next().is_some_and(|b| b.is_ascii_alphabetic())
        && name
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_'))
}

/// A `data-forma-place` in the markup.
struct Found<'a> {
    name: &'a str,
    /// Where its content would begin: after the `>` of its start tag.
    at: usize,
    /// One empty `div` with this attribute alone, outside every island.
    is_a_place: bool,
}

/// Every element of `body` that carries the attribute, in order.
fn found(body: &str) -> Result<Vec<Found<'_>>, ()> {
    let mut places = Vec::new();
    // For each open element, whether it is an island.
    let mut open: Vec<bool> = Vec::new();
    let mut position = 0;
    while let Some(relative) = body[position..].find('<') {
        let start = position + relative;
        let rest = &body[start..];
        if rest.starts_with("<!--") {
            position = start + rest.find("-->").ok_or(())? + 3;
            continue;
        }
        // The `>` that ends the tag: one inside a quoted value does not.
        let mut quoted = false;
        let end = rest.bytes().position(|byte| {
            quoted ^= byte == b'"';
            byte == b'>' && !quoted
        });
        let end = start + end.ok_or(())?;
        position = end + 1;
        if rest.starts_with("</") {
            open.pop().ok_or(())?;
            continue;
        }
        let tag = body[start + 1..end].trim_end_matches('/');
        let self_closed = tag.len() != end - start - 1;
        let (name, mut attributes) = tag
            .split_once(|c: char| c.is_ascii_whitespace())
            .unwrap_or((tag, ""));
        let mut count = 0;
        let mut is_island = false;
        let mut place = None;
        loop {
            attributes = attributes.trim_start();
            if attributes.is_empty() {
                break;
            }
            let name_end = attributes
                .find(|c: char| c == '=' || c.is_ascii_whitespace())
                .unwrap_or(attributes.len());
            let (attribute, after) = attributes.split_at(name_end);
            let value = match after.strip_prefix("=\"") {
                Some(quoted) => {
                    let (value, after) = quoted.split_once('"').ok_or(())?;
                    attributes = after;
                    value
                }
                None if after.starts_with('=') => return Err(()),
                None => {
                    attributes = after;
                    ""
                }
            };
            count += 1;
            is_island |= attribute == ISLAND;
            if attribute == ATTRIBUTE {
                place = Some(value);
            }
        }
        if let Some(name_of_place) = place {
            places.push(Found {
                name: name_of_place,
                at: end + 1,
                is_a_place: name == "div"
                    && count == 1
                    && !self_closed
                    && !open.contains(&true)
                    && body[end + 1..].starts_with("</div>"),
            });
        }
        if !self_closed && !VOID.contains(&name) {
            open.push(is_island);
        }
    }
    Ok(places)
}

/// Where the content of each place begins, with all that was given for it, in the order it was given.
fn located<'a>(
    body: &str,
    places: &'a [Given],
) -> Result<Vec<(usize, Vec<&'a str>)>, PlaceProblem> {
    let problem = |place: &str, message| PlaceProblem {
        place: place.to_owned(),
        message,
    };
    let first = places.first().map_or("", |given| given.place.as_str());
    let in_page = found(body).map_err(|()| problem(first, UNREADABLE))?;
    let mut filled: Vec<(&str, usize, Vec<&str>)> = Vec::new();
    for Given { place: name, html } in places {
        if let Some((_, _, parts)) = filled.iter_mut().find(|(known, _, _)| known == name) {
            parts.push(html.as_str());
            continue;
        }
        if !is_name(name) {
            return Err(problem(name, NOT_A_NAME));
        }
        let mut named = in_page.iter().filter(|found| found.name == name);
        let at = match (named.next(), named.next()) {
            (None, _) => return Err(problem(name, MISSING)),
            (Some(_), Some(_)) => return Err(problem(name, REPEATED)),
            (Some(only), None) if !only.is_a_place => return Err(problem(name, SHAPE)),
            (Some(only), None) => only.at,
        };
        filled.push((name, at, vec![html.as_str()]));
    }
    Ok(filled
        .into_iter()
        .map(|(_, at, parts)| (at, parts))
        .collect())
}

/// Holds each place that was given something to the rule, and changes nothing.
pub(crate) fn check(body: &str, places: &[Given]) -> Result<(), PlaceProblem> {
    if places.is_empty() {
        return Ok(());
    }
    located(body, places).map(|_| ())
}

/// `body` with each place filled. Without a place it is `body` itself, byte for byte.
pub(crate) fn fill(body: String, places: &[Given]) -> Result<String, PlaceProblem> {
    if places.is_empty() {
        return Ok(body);
    }
    let mut located = located(&body, places)?;
    located.sort_by_key(|(at, _)| *at);
    let added: usize = located
        .iter()
        .flat_map(|(_, parts)| parts)
        .map(|part| part.len())
        .sum();
    let mut filled = String::with_capacity(body.len() + added);
    let mut copied = 0;
    for (at, parts) in located {
        filled.push_str(&body[copied..at]);
        for part in parts {
            filled.push_str(part);
        }
        copied = at;
    }
    filled.push_str(&body[copied..]);
    Ok(filled)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn places(given: &[(&str, &str)]) -> Vec<Given> {
        let given = given.iter().map(|(name, html)| Given {
            place: (*name).to_owned(),
            html: RawHtml::trusted(*html),
        });
        given.collect()
    }

    const PAGE: &str = r#"<main class="a > b"><!--f:t0-->Orders<!--/f:t0--><br><div data-forma-place="orders"></div><input disabled><section data-forma-island="0" data-forma-component="Total"><p>3</p></section><div data-forma-place="notes"></div></main>"#;

    #[test]
    fn a_place_is_filled_where_it_stands_and_the_rest_keeps_every_byte() {
        let filled = fill(
            PAGE.to_owned(),
            &places(&[("notes", "<i>n</i>"), ("orders", "<b>o</b>")]),
        )
        .expect("both places");
        assert_eq!(
            filled,
            PAGE.replace(
                r#"<div data-forma-place="orders"></div>"#,
                r#"<div data-forma-place="orders"><b>o</b></div>"#
            )
            .replace(
                r#"<div data-forma-place="notes"></div>"#,
                r#"<div data-forma-place="notes"><i>n</i></div>"#
            )
        );
        assert_eq!(fill(PAGE.to_owned(), &[]).expect("no place"), PAGE);
    }

    #[test]
    fn what_is_given_twice_for_one_place_stands_in_the_order_it_was_given() {
        let given = places(&[
            ("orders", "<b>1</b>"),
            ("notes", "<i>n</i>"),
            ("orders", "<b>2</b>"),
        ]);
        let filled = fill(PAGE.to_owned(), &given).expect("both places");
        assert!(filled.contains(r#"<div data-forma-place="orders"><b>1</b><b>2</b></div>"#));
        assert!(filled.contains(r#"<div data-forma-place="notes"><i>n</i></div>"#));
    }

    #[test]
    fn a_place_that_is_not_one_empty_div_outside_every_island_is_a_problem_that_names_it() {
        let refused = |body: &str, name: &str| {
            let problem = fill(body.to_owned(), &places(&[(name, "<b>o</b>")])).expect_err(body);
            assert_eq!(problem.place, name, "{body}");
            assert_eq!(
                check(body, &places(&[(name, "")])),
                Err(PlaceProblem {
                    place: name.to_owned(),
                    message: problem.message
                })
            );
            problem.message
        };
        assert_eq!(refused(PAGE, "missing"), MISSING);
        assert_eq!(
            refused(PAGE, "Orders"),
            MISSING,
            "a name is compared byte for byte"
        );
        let twice = format!("{PAGE}{PAGE}");
        assert_eq!(refused(&twice, "orders"), REPEATED);
        for shape in [
            r#"<span data-forma-place="orders"></span>"#,
            r#"<div data-forma-place="orders" class="wide"></div>"#,
            r#"<div id="o" data-forma-place="orders"></div>"#,
            r#"<div data-forma-place="orders"> </div>"#,
            r#"<div data-forma-place="orders"><p></p></div>"#,
            r#"<div data-forma-place="orders"><!--f:t0--></div>"#,
            r#"<div data-forma-place="orders"/>"#,
            r#"<section data-forma-island="0"><div data-forma-place="orders"></div></section>"#,
            r#"<section data-forma-island="0"><p><div data-forma-place="orders"></div></p></section>"#,
        ] {
            assert_eq!(refused(shape, "orders"), SHAPE, "{shape}");
        }
        // An island that is closed before the place has no part in it, and a void element holds nothing open.
        let after = r#"<section data-forma-island="0"><input data-forma-island="1"></section><div data-forma-place="orders"></div>"#;
        assert!(check(after, &places(&[("orders", "")])).is_ok());
        for name in ["", "1st", "a b", "é", &"a".repeat(129)] {
            assert_eq!(refused(PAGE, name), NOT_A_NAME, "{name:?}");
        }
        for unreadable in [
            "<div data-forma-place=\"orders\"></div></main>",
            "<main",
            "<!--f:t0",
            "<p title=x>",
        ] {
            assert_eq!(refused(unreadable, "orders"), UNREADABLE, "{unreadable}");
        }
    }

    #[test]
    fn the_words_of_a_page_cannot_stand_for_a_place() {
        // As the walker writes them: a text and an attribute value have no `<` and no `"` of their own.
        let page = r#"<p title="&lt;div data-forma-place=&quot;orders&quot;>&lt;/div>">&lt;div data-forma-place="orders"&gt;&lt;/div&gt;</p><!--<div data-forma-place="orders"></div>-->"#;
        assert_eq!(
            fill(page.to_owned(), &places(&[("orders", "<b>o</b>")]))
                .expect_err("no element")
                .message,
            MISSING
        );
    }
}
