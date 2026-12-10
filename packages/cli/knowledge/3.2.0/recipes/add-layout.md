# Recipe: add a page inside a router layout

Template: native-router. Its `shell` page is the layout: it stays on screen, with its island state, while the router swaps the page in its `data-forma-outlet`. Each page is a separate owner in one navigation group. `CLI-012` points here.

Example: `/settings` with props `theme: string`, under the existing shell.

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

- `admin/build.ts`: `{ entry: 'src/settings/app.tsx', outfile: 'settings.js' }` in `entryPoints`; `settings: 'src/settings/app.tsx'` in `ssrEntryPoints`; `'settings'` in the `navigationGroups` owners (`['shell', 'home', 'about', 'settings']`); `'/settings': { js: ['settings'], css: ['app'] }` in `routes`.
- `admin/src/navigation.ts`: add `{ id: 'settings', path: 'settings' }` to the shell's `children`.
- `admin/src/shell/app.tsx`: a link, `<a href="/settings">Settings</a>`, in the `<nav>`.

## 3. src/main.rs

1. A props struct and a handle:
   ```rust
   #[derive(PageProps)]
   struct SettingsProps {
       theme: String,
   }
   ```
   `AppState` gets `settings: PageHandle<SettingsProps>,`. Before `pages.finalize()`, bind it like `about_page`: `let settings_page = pages.bind::<SettingsProps>("settings").unwrap_or_else(...)` with the same error loop, and add `settings: settings_page,` to the `AppState` literal.
2. Replace the `about: bool` switch with an enum, and `fn branch` with:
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
           Leaf::Settings => state.settings.render_owner(
               &SettingsProps { theme: "dark".to_string() }, &ctx, "settings-v1")?,
       };
       NavigationBranch::new(path, vec![shell, owner])
   }
   ```
   Keep the shell's props and reuse key the same on every route: that is what keeps the layout alive.
3. `render` takes `leaf: Leaf` instead of `about: bool` and calls `branch(&state, leaf)`; `home` and `about` pass `Leaf::Home` and `Leaf::About`. Add the handler and route:
   ```rust
   async fn settings(State(state): State<Arc<AppState>>, headers: HeaderMap) -> Response {
       render(state, headers, Leaf::Settings).await
   }
   ```
   `.route("/settings", get(settings))` beside `/about`.

## 4. Check, then done

1. In `admin/`, `forma check` (`forma info` shows the navigation group and its owners).
2. In `admin/`, `forma verify full` must exit 0 (both `build` and `build:ssr` compile native owners here).

A direct GET of `/settings` returns the whole document; a request with `Accept: application/vnd.forma.navigation+json` returns the typed navigation response the router uses. More: [routing](routing) and [router-readme](router-readme#native-rust-pages).
