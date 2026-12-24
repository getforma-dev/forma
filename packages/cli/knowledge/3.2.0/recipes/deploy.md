# Recipe: build a release to deploy

Templates: minimal, native-router and dashboard. The result is one binary: Rust embeds `admin/dist/` at compile time, so the server needs no Node and no asset folder at run time.

## 1. Prove it first

In `admin/`, `forma verify full` exits 0 (see [testing](recipes/testing)).

## 2. Frontend, then Rust

```bash
cd admin
npm ci --include=dev   # the build tools are dev dependencies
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

- `FORMA_PORT` picks the port (default 3000; `0` picks a free one). It prints `FORMA_LISTENING http://<address>:<port>` once bound; a BIND or LOAD line before it means the build and the binary disagree, and it exits.
- Every template listens on 127.0.0.1 unless told otherwise. Put a reverse proxy in front for the public address and TLS, and run the binary under a process supervisor.
- dashboard: `FORMA_HOST=0.0.0.0` sets the address. Its `/api/*` routes have no authentication: add it, or keep the server private, before real data goes there.
- minimal and native-router bind `Ipv4Addr::LOCALHOST` in `src/main.rs`. In a container behind a proxy, make that line read the address from a variable, with loopback as its default (`forma verify full` asks on loopback only, CLI-008). As in dashboard, an empty `FORMA_HOST` counts as unset, and a host name such as `localhost` works:

```rust
let host = std::env::var("FORMA_HOST").ok()
    .map(|h| h.trim().to_string())
    .filter(|h| !h.is_empty())
    .unwrap_or_else(|| "127.0.0.1".to_string());
let listener = tokio::net::TcpListener::bind((host.as_str(), port)).await.unwrap();
```

- Every page response carries its own CSP with a per-response nonce and `Cache-Control: no-store`. Do not add or rewrite CSP in the proxy (native-router: its native navigation needs the page's policy to be the whole policy). See [content-security-policy](content-security-policy).
- Logs go to stdout through `tracing`; render failures log their code and route.
- The service worker is off; `/sw.js` serves a retiring worker.

## 4. CI

Each template ships `.github/workflows/build.yml`, which runs the same build in CI on every push: `npm ci`, the frontend build, then `cargo build --release --locked`, with npm and Rust advisory checks. Keep it. A failed Rust advisory: run the `cargo update -p` line it prints.

More: [minimal-template](minimal-template#ci-and-release-builds), [server](server) and [stability](stability).
