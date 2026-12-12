# Recipe: add a server-rendered page

Template: minimal. A page inside the native router's layout: [add-layout](recipes/add-layout). A dashboard page: [browser-page](recipes/browser-page).

Example: `/settings` with props `theme: string` and `count: number`. Run `forma info` first.

## 1. The page file

Create `admin/src/settings/app.tsx`:

```tsx
import { h, mount } from '@getforma/core';

type SettingsProps = { theme: string; count: number };

function Settings(props: SettingsProps) {
  return (
    <main class="page">
      <h1>Settings</h1>
      <p>Theme: {props.theme}</p>
      <p>Saved items: {props.count}</p>
    </main>
  );
}

mount(() => Settings({ theme: '', count: 0 }), '#app');
```

The file ends with one `mount(...)`. Its values are only the browser build's defaults; on the server, Rust supplies the props.

## 2. build.ts: three keys

In `admin/build.ts`, add the page to all three:

```ts
entryPoints: [/* ... */ { entry: 'src/settings/app.tsx', outfile: 'settings.js' }],
routes: { /* ... */ '/settings': { js: ['settings'], css: ['app'] } },
// inside the existing isSsr object:
ssrEntryPoints: { /* ... */ settings: 'src/settings/app.tsx' },
```

## 3. src/main.rs: struct, bind, route, handler

1. Beside `AboutProps`:
   ```rust
   #[derive(PageProps)]
   struct SettingsProps {
       theme: String,
       count: u32,
   }
   ```
   Rust `snake_case` fields are `camelCase` on the wire (`user_name` is TS `userName`).
2. `AppState` gets `settings: Option<PageHandle<SettingsProps>>,`.
3. Copy the `let about_page = match manifest.route("/about") ... };` statement to just before `pages.finalize()`. In the copy, rename `about_page` to `settings_page`, `"/about"` to `"/settings"`, `AboutProps` to `SettingsProps` and `("about")` to `("settings")`. Add `settings: settings_page,` to the `AppState { ... }` literal.
4. Add `.route("/settings", get(settings))` after the `/about` route.
5. Copy `async fn about` to `async fn settings`. In the copy use `"/settings"`, the title `"Settings"`, `&state.settings`, and real props:
   ```rust
   Some(page) => page.render(&SettingsProps { theme: "dark".to_string(), count: 3 }, &ctx),
   ```
   Compute values in Rust, never in JSX (BUILD-610).

The title is `RenderCtx::new().with_title(..)` in the handler. Forma 3.2 has no API for a meta description or Open Graph tags: tell the user so, do not rewrite the response.

## 4. Check, then done

1. In `admin/`: `forma check`; fix each finding at its file:line (`forma explain <CODE>`).
2. `forma verify full` must exit 0: `npm run build:ssr`, `cargo build --locked`, startup binds the props, and one GET per route without a parameter in build.ts.

If startup prints BIND-101, a TS field has no Rust field: see [declared-props](declared-props). `missing declared route /settings` means `routes` in build.ts lacks the path.

## 5. A page with a parameter

`/blog/:slug`: follow the steps above, with that route in build.ts and in `manifest.route("/blog/:slug")`, but write `.route("/blog/{slug}", get(post))` for Axum, which refuses `:slug` at startup. The handler also takes `Path(slug): Path<String>` (`use axum::extract::Path`). For a missing row, render the page and answer `(StatusCode::NOT_FOUND, page).into_response()`. `forma verify full` does not request this route: open one yourself.

## 6. A not-found page

Add the page with the steps above, at `/_not-found`: `'/_not-found': { js: ['not-found'], css: ['app'] }` in `routes` (with `js: []` it is a browser route: a blank page here, BIND-107 in a native-router app). Its own handler answers 200, which `forma verify full` needs; the fallback shows the same page with 404 at every unknown address:

```rust
.route("/_not-found", get(not_found))
.fallback(missing)

async fn missing(state: State<Arc<AppState>>) -> Response {
    (StatusCode::NOT_FOUND, not_found(state).await).into_response()
}
```

In a native-router app, leave it out of `navigationGroups` and navigation.ts, bind it like `about_page`, and answer `state.not_found.render(&NotFoundProps {}, &RenderCtx::new().with_title("Not found"))`: no `render_owner`, no `with_navigation` (a 500).

## 7. A header or footer on every page

No router needed: put the component in a file of its own, `admin/src/layout.tsx`, with no `mount` and no line in build.ts:

```tsx
import { h } from '@getforma/core';

export function Header(props: { title: string }) {
  return <header><p>{props.title}</p><nav><a href="/">Home</a></nav></header>;
}
```

In each page file, `import { Header } from '../layout';` and `<Header title="Settings" />`. If it has handlers, register it in each page's one call: `await activateIslands({ Counter, Header });`.
