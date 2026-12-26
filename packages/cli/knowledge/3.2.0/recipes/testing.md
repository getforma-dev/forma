# Recipe: test a Forma app

Templates: minimal, native-router and dashboard. Four layers, fastest first. Run the `forma` commands in `admin/`.

## 1. Static: `forma check`

Seconds; runs nothing. The compiler, lint and TypeScript layers report findings with file:line. The TypeScript layer uses TypeScript's JavaScript API, which TypeScript 5 and 6 have and 7 has not: with `typescript` 7 it is n/a (one info line). The templates pin `^5.7.0`. `forma explain <CODE>` shows a failing and a passing example; `forma docs <slug>` reads the doc a finding names. A clean check is not done.

## 2. Real: `forma verify full`

The done command. It runs the frontend build (`npm run build:ssr` where the app has that script, as minimal and native-router do; `npm run build` where it has none, as dashboard), `cargo build --locked`, starts the server at the app root, as `cargo run` does (also when you run verify in `admin/`), checks that every page's props bind, and sends one GET per route without a parameter in build.ts (open `/blog/:slug` yourself). An API or form route of main.rs is not requested: try it yourself with `curl`, or in a test. Exit 0 is done if `forma check` is clean too: verify does not run TypeScript, so a type error can pass it. The first run compiles Rust: allow 10 minutes, or run it in the background and read its result.

A route of a navigation group (native-router) gets two requests from verify full: a plain GET and a GET with `Accept: application/vnd.forma.navigation+json`, and both answer 200. For one it did not request, send both yourself, with the server running:

```sh
curl -i http://127.0.0.1:<port>/blog/first-post
curl -i -H 'Accept: application/vnd.forma.navigation+json' http://127.0.0.1:<port>/blog/first-post
```

To see the app yourself: `cargo run` at the app root, in the background, then open the address on its `FORMA_LISTENING` line. `FORMA_PORT` sets the port (`0` picks a free one). Without it the port is 3000; where another app holds that, yours stops ("Address already in use") and the page you see is the other one's.

## 3. Rust unit tests: `cargo test --locked`

At the app root. The templates ship no Rust tests, so `cargo test` passes with none. Keep the logic that computes props in plain functions, and test those:

```rust
fn home_props(count: u32) -> HomeProps {
    HomeProps { count }
}

#[cfg(test)]
mod tests {
    #[test]
    fn home_props_carry_the_count() {
        assert_eq!(super::home_props(7).count, 7);
    }
}
```

The handler then calls `home.render(&home_props(7), &ctx)`. Build the frontend first: the binary embeds `admin/dist/`.

## 4. Browser tests

dashboard ships Playwright tests in `admin/tests/`. In `admin/`:

```bash
npx playwright install chromium   # once per machine
npm run build
npm test
```

Its config starts `cd .. && cargo run` on port 3000 and reuses a server already listening there, so stop any old server on 3000 first. A test for a new page:

```ts
import { test, expect } from '@playwright/test';

test('reports page lists the API rows', async ({ page }) => {
  await page.goto('/reports');
  await expect(page.locator('h1')).toContainText('Reports');
  await expect(page.locator('li', { hasText: 'Weekly uptime' })).toBeVisible();
});
```

minimal and native-router ship no browser tests. Their SSR HTML is in the response, so a server smoke test covers it: at the app root, `FORMA_PORT=0 cargo run` prints `FORMA_LISTENING http://127.0.0.1:<port>` once bound (a BIND or LOAD line before it is a failure); `curl -i http://127.0.0.1:<port>/` answers 200. Stop the server afterwards.

The router adds a `role="status"` element of its own, beside the page: look for yours inside the page, `page.getByRole('main').getByRole('status')`.

If the app has tests (`npm test`, `cargo test`), they pass too before you call the work done.
