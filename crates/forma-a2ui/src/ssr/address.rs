//! Which address a picture, a sound or a film may be loaded from, in HTML that a browser reads before any script of
//! the page has looked at it (AS-6, AS-11): `packages/a2ui/src/renderer/media.ts` and `engine/address.ts`.
//!
//! A page asks its browser what an address means. A server has no browser, so it takes only an address that every
//! browser reads as it is written, and leaves out any other one. Then the page may allow what stands in no HTML
//! from a server. It draws the surface itself in that case, and nothing is loaded that it would not load.
//!
//! A relative path continues the address of the page, which only the application knows. Without it a relative path
//! is left out too.

/// One place that media may come from: an origin, and a path under it.
#[derive(Debug, PartialEq, Eq)]
struct Place {
    origin: String,
    path: String,
}

/// The rule for the media of one page.
#[derive(Debug, Default)]
pub(super) struct Media {
    allowed: Vec<Place>,
    /// Where the page is, if the application said so: what a relative path continues.
    page: Option<Place>,
}

impl Media {
    /// Each of `origins` may have a path: one that ends in `/` stands for all below it, and any other for one file.
    /// An entry that is no plain http or https address allows nothing. `page` is the address of the page.
    pub(super) fn new(origins: &[String], page: Option<&str>) -> Self {
        let allowed = origins.iter().filter_map(|origin| read(origin)).collect();
        let page = page.and_then(read);
        Self { allowed, page }
    }

    /// Whether the address may stand in the HTML. It is used as it is written, or not at all.
    pub(super) fn allows(&self, address: &str) -> bool {
        let Some(asked) = read(address).or_else(|| self.continued(address)) else {
            return false;
        };
        self.allowed.iter().any(|place| {
            place.origin == asked.origin
                && if place.path.ends_with('/') {
                    asked.path.starts_with(&place.path)
                } else {
                    asked.path == place.path
                }
        })
    }
}

impl Media {
    /// Where a relative path leads from the page: `/logo.png`, `pictures/a.png`, or nothing but a query.
    ///
    /// Refused, though a browser may read it: `//host`, which names another host; a first part with a colon, which
    /// a browser reads as a scheme; and what [`read`] refuses of a path.
    fn continued(&self, address: &str) -> Option<Place> {
        let page = self.page.as_ref()?;
        let printable = |byte: u8| byte.is_ascii_graphic() && byte != b'\\';
        if address.is_empty() || !address.bytes().all(printable) || address.starts_with("//") {
            return None;
        }
        let end = address.find(['?', '#']).unwrap_or(address.len());
        let path = &address[..end];
        let first = path.split('/').next().unwrap_or_default();
        if first.contains(':') || !is_plain_path(path) {
            return None;
        }
        let path = if path.is_empty() {
            page.path.clone()
        } else if path.starts_with('/') {
            path.to_owned()
        } else {
            // In the folder of the page: its path up to the last `/`.
            let folder = page.path.rfind('/').map_or("/", |at| &page.path[..=at]);
            format!("{folder}{path}")
        };
        Some(Place {
            origin: page.origin.clone(),
            path,
        })
    }
}

/// Whether a browser writes a path as it is written here, and goes nowhere else for a `.` or a `..` in it.
fn is_plain_path(path: &str) -> bool {
    let written_as_it_is =
        |byte: u8| byte.is_ascii_alphanumeric() || b"/-._~!$&'()*+,;=:@%".contains(&byte);
    let is_dots = |part: &str| {
        let part = part.replace("%2e", ".").replace("%2E", ".");
        part == "." || part == ".."
    };
    path.bytes().all(written_as_it_is) && !path.split('/').any(is_dots)
}

/// The origin and the path of a complete http or https address, if every browser reads them as they are written.
///
/// Refused, though a browser may read it: anything but printable ASCII; a host that is not letters, digits, hyphens
/// and dots, or that a browser would read as a number; a path with a `.` or `..` part, or with a character that a
/// browser writes another way.
fn read(address: &str) -> Option<Place> {
    let printable = |byte: u8| byte.is_ascii_graphic() && byte != b'\\';
    if !address.bytes().all(printable) {
        return None;
    }
    let (scheme, rest) = address.split_once("://")?;
    let scheme = scheme.to_ascii_lowercase();
    let default_port = match scheme.as_str() {
        "http" => 80,
        "https" => 443,
        _ => return None,
    };
    let end = rest.find(['/', '?', '#']).unwrap_or(rest.len());
    let (authority, after) = rest.split_at(end);
    // A user name, which hides the host from a person who reads the address.
    if authority.contains('@') {
        return None;
    }
    let (host, port) = match authority.split_once(':') {
        Some((host, port)) => (host, Some(port)),
        None => (authority, None),
    };
    let port = match port {
        None | Some("") => default_port,
        Some(digits) if digits.len() <= 5 && digits.bytes().all(|digit| digit.is_ascii_digit()) => {
            digits.parse::<u32>().ok().filter(|port| *port <= 65_535)?
        }
        Some(_) => return None,
    };
    let host = host.to_ascii_lowercase();
    let plain = |byte: u8| byte.is_ascii_alphanumeric() || byte == b'-' || byte == b'.';
    if host.is_empty() || !host.bytes().all(plain) || reads_as_a_number(&host) {
        return None;
    }
    let path_end = after.find(['?', '#']).unwrap_or(after.len());
    let path = &after[..path_end];
    if !is_plain_path(path) {
        return None;
    }
    let origin = if port == default_port {
        format!("{scheme}://{host}")
    } else {
        format!("{scheme}://{host}:{port}")
    };
    let path = if path.is_empty() { "/" } else { path };
    Some(Place {
        origin,
        path: path.to_owned(),
    })
}

/// Whether a browser reads the host as an IPv4 address: its last part is a number, in decimal or with `0x`. Only four
/// plain decimal parts are then read as they are written.
fn reads_as_a_number(host: &str) -> bool {
    let parts: Vec<&str> = host.strip_suffix('.').unwrap_or(host).split('.').collect();
    let is_digits = |part: &str| !part.is_empty() && part.bytes().all(|byte| byte.is_ascii_digit());
    let last = parts.last().copied().unwrap_or_default();
    let hex = last.strip_prefix("0x");
    let is_number = is_digits(last)
        || hex.is_some_and(|digits| digits.bytes().all(|byte| byte.is_ascii_hexdigit()));
    if !is_number {
        return false;
    }
    let plain = |part: &&str| {
        is_digits(part)
            && (part.len() == 1 || !part.starts_with('0'))
            && part.parse::<u16>().is_ok_and(|number| number <= 255)
    };
    !(parts.len() == 4 && !host.ends_with('.') && parts.iter().all(plain))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn media(origins: &[&str]) -> Media {
        let origins: Vec<String> = origins.iter().map(|origin| (*origin).to_owned()).collect();
        Media::new(&origins, None)
    }

    fn media_at(origins: &[&str], page: &str) -> Media {
        let origins: Vec<String> = origins.iter().map(|origin| (*origin).to_owned()).collect();
        Media::new(&origins, Some(page))
    }

    #[test]
    fn an_address_is_allowed_by_its_origin_and_by_a_path_as_in_the_policy_of_a_page() {
        let media = media(&[
            "https://media.example/shop/",
            "http://LOCALHOST:8080",
            "https://one.example/logo.png",
        ]);
        for allowed in [
            "https://media.example/shop/a.png",
            "HTTPS://Media.Example:443/shop/a/b.png?w=1#top",
            "http://localhost:8080/a.png",
            "http://localhost:8080",
            "https://one.example/logo.png?v=2",
        ] {
            assert!(media.allows(allowed), "{allowed}");
        }
        for refused in [
            "https://media.example/other/a.png",
            "https://media.example/shop",
            "http://media.example/shop/a.png",
            "https://media.example:444/shop/a.png",
            "https://media.example.evil.example/shop/a.png",
            "http://localhost/a.png",
            "https://one.example/logo.png/x",
            "https://one.example/",
        ] {
            assert!(!media.allows(refused), "{refused}");
        }
    }

    #[test]
    fn what_a_browser_may_read_as_something_else_is_left_out() {
        let media = media(&[
            "https://media.example/",
            "https://127.0.0.1/",
            "https://xn--bcher-kva.example/",
        ]);
        assert!(media.allows("https://127.0.0.1/a.png"));
        assert!(media.allows("https://xn--bcher-kva.example/a.png"));
        for refused in [
            "",
            "a.png",
            "/a.png",
            "//media.example/a.png",
            "https:media.example/a.png",
            "https:/media.example/a.png",
            "javascript:alert(1)",
            "data:image/png;base64,AAAA",
            "https://user@media.example/a.png",
            "https://media.example@evil.example/a.png",
            "https://media.example\\@evil.example/a.png",
            "https://media.example/a b.png",
            "https://media.example/a\tb.png",
            "https://media.example/\u{e9}.png",
            "https://m\u{e9}dia.example/a.png",
            "https://media.example/shop/../../a.png",
            "https://media.example/%2e%2E/a.png",
            "https://media.example/./a.png",
            "https://media.example/a\"b.png",
            "https://media.example/a<b>.png",
            "https://media.example:99999/a.png",
            "https://media.example:80a/a.png",
            "https://media%2eexample/a.png",
            "https://[::1]/a.png",
            "https://2130706433/a.png",
            "https://0x7f.0.0.1/a.png",
            "https://127.1/a.png",
            "https://127.0.0.01/a.png",
            "https://127.0.0.1./a.png",
            "ftp://media.example/a.png",
        ] {
            assert!(!media.allows(refused), "{refused:?}");
        }
        // An entry of the list that is no such address allows nothing, and the others stay.
        let odd = super::Media::new(
            &[
                "media.example".to_owned(),
                "https://media.example/".to_owned(),
            ],
            None,
        );
        assert_eq!(odd.allowed.len(), 1);
    }

    #[test]
    fn a_relative_path_continues_the_address_of_the_page_and_is_left_out_without_one() {
        let own = media_at(
            &["https://shop.example"],
            "https://shop.example/orders/42?tab=1",
        );
        for allowed in [
            "/media/a.png",
            "a.png",
            "pictures/a.png?w=2",
            "?w=2",
            "#top",
            "/",
        ] {
            assert!(own.allows(allowed), "{allowed}");
        }
        for refused in [
            "",
            "//evil.example/a.png",
            "/\\evil.example/a.png",
            "../a.png",
            "a/../../b.png",
            "./a.png",
            "/%2e%2e/a.png",
            "javascript:alert(1)",
            "data:image/png;base64,AAAA",
            "a:b.png",
            "a b.png",
            "\u{e9}.png",
        ] {
            assert!(!own.allows(refused), "{refused:?}");
        }
        // The path of the list counts for where it leads, as for a complete address.
        let below = media_at(
            &["https://shop.example/media/"],
            "https://shop.example/orders/42",
        );
        assert!(below.allows("/media/a.png"));
        assert!(!below.allows("a.png"));
        assert!(!below.allows("/orders/a.png"));
        let folder = media_at(
            &["https://shop.example/orders/"],
            "https://shop.example/orders/42",
        );
        assert!(folder.allows("a.png"));
        // A page whose own origin is not on the list loads nothing from itself.
        let other = media_at(&["https://media.example"], "https://shop.example/orders/42");
        assert!(!other.allows("/media/a.png"));
        assert!(other.allows("https://media.example/a.png"));
        // Without the page's address, and with one that is no plain address, a relative path is left out.
        assert!(!media(&["https://shop.example"]).allows("/media/a.png"));
        assert!(!media_at(&["https://shop.example"], "/orders/42").allows("/media/a.png"));
    }
}
