# Recipe: post a form to the server

Template: minimal. A plain HTML form posts to an Axum handler, which changes server state and redirects (post, redirect, get). It works without JavaScript, and the page's CSP already allows it (`form-action 'self'`: post only to the same origin). A dashboard app saves through a JSON route: [browser-page section 5](recipes/browser-page#5-save-data-and-refresh).

Example: the home page posts an amount; the server adds it to a count and redirects to `/`, which renders the new count.

## 1. The form: `admin/src/home/app.tsx`

Inside `Home`, after `<Counter ... />`:

```tsx
<form method="post" action="/count">
  <label>
    Add <input name="amount" type="number" value="1" min="1" max="100" />
  </label>
  <button type="submit">Save</button>
</form>
```

No island is needed: the browser submits the form.

A standard HTML attribute that Forma 3.2's JSX types lack is TS2322 from `forma check` (`inputmode`, `datetime`, `formnovalidate`). Where TypeScript suggests a camelCase spelling ("Did you mean 'maxLength'?"), use it. Otherwise keep the attribute and declare it in `admin/src/jsx.d.ts`, on its element's own interface. On the base `HTMLAttributes`, a name another element already declares (`max`, `min`, `value`, `type`, `name`, `open`) takes a type every element's own fits (`string | number | (() => string | number)` for `max` and `value`), or node_modules breaks (TS2430). Do not drop a standard attribute. Any other name (`key`, `defaultValue`, a misspelling) is no HTML attribute: correct it or remove it (`value=`; createList's key function). An event handler the types lack (`onToggle`, `onDragStart`) is wired: keep it, and declare it as a function.

```ts
export {};
declare global {
  namespace JSX {
    interface InputHTMLAttributes { inputmode?: string }
    interface ButtonHTMLAttributes { formnovalidate?: boolean }
    interface HTMLAttributes<T extends EventTarget = HTMLElement> { datetime?: string; onToggle?: (e: Event) => void } // time has no interface of its own
  }
}
```

## 2. The handler: `src/main.rs`

Imports (no new crate: Axum's `Form` is enabled by default, and `HashMap` needs no `serde` derive, so `Cargo.lock` stays as it is and `cargo build --locked` passes):

```rust
use axum::{extract::{Form, State}, http::HeaderMap, response::{IntoResponse, Redirect, Response}, routing::{get, post}};
use std::collections::HashMap;
use std::sync::atomic::{AtomicU32, Ordering};
```

Merge these into the existing `use axum::{...}` lines. Then:

1. `AppState` gets `count: AtomicU32,`; the `AppState { ... }` literal gets `count: AtomicU32::new(7),`.
2. The `home` handler renders the live value: `home.render(&HomeProps { count: state.count.load(Ordering::Relaxed) }, &ctx)`.
3. Add the route `.route("/count", post(add_count))` and the handler:

```rust
async fn add_count(
    State(state): State<Arc<AppState>>,
    headers: HeaderMap,
    Form(form): Form<HashMap<String, String>>,
) -> Response {
    // Refuse a post from another site: Sec-Fetch-Site says so, or else Origin's host is not Host.
    let value = |name| headers.get(name).and_then(|v| v.to_str().ok());
    let own = match (value("sec-fetch-site"), value("origin")) {
        (Some(site), _) => site == "same-origin" || site == "none",
        (None, Some(origin)) => origin.split_once("://").is_some_and(|(_, host)| value("host") == Some(host)),
        (None, None) => true, // not a browser: curl, a test
    };
    if !own {
        return StatusCode::FORBIDDEN.into_response();
    }
    let amount = form.get("amount").and_then(|v| v.parse::<u32>().ok());
    match amount {
        Some(n) if (1..=100).contains(&n) => {
            state.count.fetch_add(n, Ordering::Relaxed);
            Redirect::to("/").into_response()
        }
        _ => (StatusCode::BAD_REQUEST, "amount must be 1 to 100").into_response(),
    }
}
```

- Validate every field on the server; the input's `min` and `max` are only hints.
- `Redirect::to` answers 303, so a reload does not post again.
- The template has no sessions: before a form changes a user's data, check the session in this handler too.
- Keep state in `AppState` (or your database); the page shows it through its props, never by reading the server in JSX.

## 3. Check, then done

1. In `admin/`, `forma check`.
2. In `admin/`, `forma verify full` must exit 0 (it GETs each route without a parameter in build.ts; it does not post).
3. Try the post: `FORMA_PORT=0 cargo run` prints `FORMA_LISTENING http://127.0.0.1:<port>`; then `curl -i -X POST --data amount=5 http://127.0.0.1:<port>/count` answers `303` with `location: /`, and `curl http://127.0.0.1:<port>/` shows the count 12. Stop the server afterwards.
