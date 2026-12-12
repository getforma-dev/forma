# Recipe: add a page inside a router layout

Template: native-router. Its `shell` page is the layout: it and its island state stay while the router swaps the page. Each page is an owner in one navigation group.

These pages, the shell included, may not hold an `img`, `svg`, `math`, `audio`, `video`, `source`, `iframe` or custom element, a `style` or HTML `on*` attribute (JSX `onClick` is fine), or a link that is not relative (`https:`, `mailto:`). `forma check` may not report it; every GET answers 500 (RENDER-601). Such a page stays out of `navigationGroups` and the shell's `children`: bind it alike, answer `state.about.render(&AboutProps {}, &RenderCtx::new().with_title("About"))` (no `with_navigation`: the same 500), and link to it plainly: a full load.

Example: `/settings`, prop `theme: string`.

## 1. The page file

`admin/src/settings/app.tsx`:

```tsx
import { h, mount } from '@getforma/core';

type SettingsProps = { theme: string };

function Settings(props: SettingsProps) {
  return <main><h1>Settings</h1><p>Theme: {props.theme}</p></main>;
}
mount(() => Settings({ theme: '' }), '#app');
```

## 2. Six edits in three frontend files

- `admin/build.ts`: `{ entry: 'src/settings/app.tsx', outfile: 'settings.js' }` in `entryPoints`; `settings: 'src/settings/app.tsx'` in `ssrEntryPoints`; `'settings'` in the `navigationGroups` owners; `'/settings': { js: ['settings'], css: ['app'] }` in `routes`.
- `admin/src/navigation.ts`: add `{ id: 'settings', path: 'settings' }` to the shell's `children`.
- `admin/src/shell/app.tsx`: `<a href="/settings">Settings</a>` in the `<nav>`.

## 3. src/main.rs

1. A props struct and a handle:
   ```rust
   #[derive(PageProps)]
   struct SettingsProps {
       theme: String,
   }
   ```
   `AppState` gets `settings: PageHandle<SettingsProps>,`, and its literal `settings: settings_page,`. Before `pages.finalize()`, bind it like `about_page`: `let settings_page = pages.bind::<SettingsProps>("settings").unwrap_or_else(...)` with the same error loop.
2. Replace the `about: bool` switch with an enum and `fn branch` with:
   ```rust
   #[derive(Clone, Copy)]
   enum Leaf { Home, About, Settings }

   fn branch(state: &AppState, leaf: Leaf) -> Result<NavigationBranch, RenderError> {
       let (title, path) = match leaf {
           Leaf::Home => ("Home", "/"),
           Leaf::About => ("About", "/about"),
           Leaf::Settings => ("Settings", "/settings"),
       };
       let ctx = RenderCtx::new().with_title(title).with_navigation(state.navigation.clone());
       let shell = state.shell.render_owner(&CountProps { count: 0 }, &ctx, "persistent-layout")?;
       let owner = match leaf {
           Leaf::Home => state.home.render_owner(&CountProps { count: 7 }, &ctx, "home-v1")?,
           Leaf::About => state.about.render_owner(&AboutProps {}, &ctx, "about-v1")?,
           Leaf::Settings => state.settings.render_owner(&SettingsProps { theme: "dark".to_string() }, &ctx, "settings-v1")?,
       };
       NavigationBranch::new(path, vec![shell, owner])
   }
   ```
   Keep the shell's props and reuse key (1 to 128 of `A-Za-z0-9-_.:`, never the route path) the same on every route.
3. `render` takes `leaf: Leaf`, not `about: bool`, and calls `branch(&state, leaf)`; `home`, `about` and a copy of it, `settings`, pass `Leaf::Home`, `Leaf::About`, `Leaf::Settings`; add `.route("/settings", get(settings))`.

## 4. Check, then done

In `admin/`: `forma check`, then `forma verify full` must exit 0. More: [router-readme](router-readme#native-rust-pages).

## 5. A page with a parameter

`/blog/:slug`: `:slug` in build.ts and navigation.ts (`path: 'blog/:slug'`), `{slug}` in Axum. `NavigationBranch::new` takes `uri.path()`, never the query (a 500, RENDER-601: read `?q=` with Axum's `Query`), so the leaf carries it:

```rust
enum Leaf<'a> { Home, About, Settings, Post(&'a str, Option<&'a PostProps>) }
// render now takes leaf: Leaf<'_>
// in branch, one arm in each match, then its last lines:
Leaf::Post(path, _) => ("Post", path),
Leaf::Post(_, post) => state.post.render_owner(post.unwrap_or(&missing), &ctx, "post-v1")?,
let status = if matches!(leaf, Leaf::Post(_, None)) { StatusCode::NOT_FOUND } else { StatusCode::OK };
Ok(NavigationBranch::new(path, vec![shell, owner])?.with_status(status).expect("200 or 404"))

// .route("/blog/{slug}", get(post)); use axum::extract::Path, axum::http::Uri
async fn post(State(state): State<Arc<AppState>>, Path(slug): Path<String>, uri: Uri, headers: HeaderMap) -> Response {
    let post = find_post(&slug); // Option<PostProps>
    render(state, headers, Leaf::Post(uri.path(), post.as_ref())).await
}
```

`missing` is a `PostProps` that says so. `forma verify full` does not request this route: open one yourself, both requests of [testing](recipes/testing).
