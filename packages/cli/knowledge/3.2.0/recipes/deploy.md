# Recipe: build a release to deploy

Templates: minimal, native-router and dashboard. The result is one binary: Rust embeds `admin/dist/` at compile time, so the server needs no Node and no asset folder at run time.

## 1. Prove it first

In `admin/`, `forma verify full` exits 0 (see [testing](recipes/testing)).

## 2. Frontend, then Rust

```bash
cd admin
npm ci
npm run build:ssr   # minimal; native-router and dashboard: npm run build
cd ..
cargo build --release --locked
```

- Always the frontend first: a binary built before `admin/dist/` exists, or from an old `admin/dist/`, serves the old pages.
- `npm ci` and `--locked` install exactly the committed lockfiles. Never edit `package-lock.json`, `Cargo.lock`, `admin/dist/` or `.ir` files by hand.
- The binary is `target/release/<package name>` (the `name` in `Cargo.toml`). Build it on, or for, the OS and CPU it runs on.

## 3. Run it

```bash
FORMA_PORT=8080 ./target/release/<package name>
```

- `FORMA_PORT` picks the port (default 3000; `0` picks a free one). It prints `FORMA_LISTENING http://127.0.0.1:<port>` once bound; a BIND or LOAD line before it means the build and the binary disagree, and it exits.
- It listens on 127.0.0.1 only. Put a reverse proxy in front for the public address and TLS, and run the binary under a process supervisor.
- Every page response carries its own CSP with a per-response nonce and `Cache-Control: no-store`. Do not add or rewrite CSP in the proxy (native-router: its native navigation needs the page's policy to be the whole policy). See [content-security-policy](content-security-policy).
- Logs go to stdout through `tracing`; render failures log their code and route.
- The service worker is off; `/sw.js` serves a retiring worker.
- dashboard: its `/api/*` routes have no authentication. Add it, or keep the server private, before real data goes there.

## 4. CI

Each template ships `.github/workflows/build.yml`, which runs the same build in CI on every push: `npm ci`, the frontend build, then `cargo build --release --locked`, with npm and Rust advisory checks. Keep it.

More: [minimal-template](minimal-template#ci-and-release-builds), [server](server) and [stability](stability).
