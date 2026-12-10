# Recipe: add a browser-rendered page

Template: dashboard. Its pages render in the browser on purpose: the server sends one shell (`render_browser_shell`), and `@getforma/router` swaps pages inside one layout. There are no page props; a page loads its data from a JSON route. For a server-rendered page use [add-page](recipes/add-page) instead; never move a page to the browser just to silence a BUILD code.

Example: `/reports`, listing rows from a new `/api/reports`.

## 1. The page: `admin/src/pages/ReportsPage.tsx`

```tsx
import { h, createShow, createList } from '@getforma/core';
import { createFetch } from '@getforma/core/http';

interface Report {
  id: number;
  title: string;
}

export function ReportsPage() {
  const reports = createFetch<Report[]>('/api/reports');
  return (
    <section class="p-8">
      {createShow(
        () => !!reports.error(),
        () => <p>Failed to load reports: {() => reports.error()?.message || 'Unknown error'}</p>,
      )}
      {createShow(
        () => !!reports.data(),
        () => (
          <ul>
            {createList(() => reports.data() ?? [], r => r.id, r => (<li>{r.title}</li>) as HTMLElement)}
          </ul>
        ),
      )}
    </section>
  );
}
```

Lists use `createList`, never `.map()`; a row is cast `as HTMLElement` (else TS2322 from `forma check`).

## 2. Register it: `admin/src/app.tsx`

- `import { ReportsPage } from './pages/ReportsPage';`
- In the router's `children`: `{ id: 'reports', path: 'reports', render: () => <ReportsPage /> as HTMLElement },`
- In `PAGE_META`: `reports: { title: 'Reports', subtitle: 'Weekly summaries.' },` (the top bar's title).
- In `Sidebar`: `{navItem('reports', ICON_BAR_CHART, 'Reports')}`.

`admin/build.ts` does not change: the one `dashboard` entry serves every page.

## 3. The server: `src/main.rs` and `src/data.rs`

```rust
// data.rs
#[derive(Serialize, Clone)]
pub struct Report {
    pub id: u32,
    pub title: String,
}

pub fn get_reports() -> Vec<Report> {
    vec![Report { id: 1, title: "Weekly uptime".into() }]
}

// main.rs
async fn api_reports() -> Json<Vec<data::Report>> {
    Json(data::get_reports())
}
```

Routes, beside the others: `.route("/reports", get(page_dashboard))` (a direct load or a refresh of `/reports` gets the shell) and `.route("/api/reports", get(api_reports))`. The template's `/api/*` routes have no authentication: add it before real data goes there.

## 4. Check, then done

1. In `admin/`, `forma check` (the compiler layer is n/a here: nothing is server-rendered).
2. In `admin/`, `forma verify full` must exit 0.
3. The shell is the same for every route, so only a browser shows the page: add a Playwright test, see [testing](recipes/testing), and run `npm test` in `admin/`.

More: [routing](routing#browser-routes) and [rendering-modes](rendering-modes).
