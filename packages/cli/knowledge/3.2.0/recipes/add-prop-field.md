# Recipe: add a prop field to a page

Template: minimal (the same contract holds for every SSR page). A page's TypeScript props type and its Rust `#[derive(PageProps)]` struct must match; the server checks them at startup, before it listens.

Example: the home page gains `userName`, set by the Rust handler.

## 1. TypeScript: `admin/src/home/app.tsx`

```tsx
type HomeProps = { count: number; userName: string };
type CounterProps = { count: number };

function Counter(props: CounterProps) {
  // body unchanged
}
```

- In the template, the `Counter` island is typed with `HomeProps`. Give it its own type, as above: otherwise `userName` becomes a required island input and the build fails with BUILD-610 "missing declared island input userName".
- Show the value: `<p>Signed in as {props.userName}</p>` inside `Home`.
- Update the browser default at the end of the file: `mount(() => Home({ count: 0, userName: '' }), '#app');` (else TS2741 from `forma check`).

## 2. Rust: `src/main.rs`

```rust
#[derive(PageProps)]
struct HomeProps {
    count: u32,
    user_name: String,
}
```

and in the `home` handler:

```rust
Some(home) => home.render(
    &HomeProps {
        count: 7,
        user_name: "Ada".to_string(),
    },
    &ctx,
),
```

Rules:
- Rust `snake_case` is `camelCase` on the wire: `user_name` is `userName`. To keep another wire name, add `#[props(rename = "user_name")]` to the field.
- Every TS field must exist in Rust, else startup prints BIND-101 and exits.
- `Option<T>` in Rust cannot back a required TS field; use `userName?: string` for an optional one.
- Integers stay within 2^53-1. Supported types: bool, String, numbers, arrays (`Vec`), `Option`, nested structs, string enums. See [declared-props](declared-props).
- Compute derived values (totals, labels, dates) in the handler and pass each as its own prop; arithmetic or formatting in JSX is BUILD-610.

## 3. Check, then done

1. In `admin/`, `forma check`: a missing default or a wrong type shows here with its file:line.
2. In `admin/`, `forma verify full` must exit 0. It binds the props at startup, which is where a TS and Rust mismatch shows (`forma explain BIND-101`).
