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

## 4. Text with formatting (Markdown, CMS text)

An SSR page refuses raw HTML (`dangerouslySetInnerHTML` with a prop: BUILD-610), and `browserOnly` is not the way out. Parse the text in Rust into rows of typed props, and render them with `createList` and `createShow`, nested where needed. Lists nest at most 4 levels deep; each choice is its own boolean (`is_heading`, `is_bold`), and a row field is read directly (`b.text`, never `b.spans[0]`). The about page, with `createList, createShow` added to its import:

```tsx
type Span = { id: number; text: string; isBold: boolean };
type Block = { id: number; isHeading: boolean; text: string; spans: Span[] };
type AboutProps = { body: Block[] };

function About(props: AboutProps) {
  return (
    <main class="page">
      {createList(() => props.body, b => b.id, b => (
        <section>
          {createShow(() => b.isHeading, () => <h2>{b.text}</h2>, () => (
            <p>
              {createList(() => b.spans, s => s.id, s => (
                <span>{createShow(() => s.isBold, () => <strong>{s.text}</strong>, () => <span>{s.text}</span>)}</span>
              ) as HTMLElement)}
            </p>
          ))}
        </section>
      ) as HTMLElement)}
    </main>
  );
}
mount(() => About({ body: [] }), '#app');
```

In `src/main.rs` (a sketch of a parser: `# ` heading, blank line, `**` bold):

```rust
#[derive(PageProps)]
struct Span { id: u32, text: String, is_bold: bool }
#[derive(PageProps)]
struct Block { id: u32, is_heading: bool, text: String, spans: Vec<Span> }
#[derive(PageProps)]
struct AboutProps { body: Vec<Block> }

fn parse_markdown(md: &str) -> Vec<Block> {
    let mut id = 0;
    let mut next = || { id += 1; id };
    md.split("\n\n").map(|para| {
        let (is_heading, text) = match para.strip_prefix("# ") { Some(t) => (true, t), None => (false, para) };
        let spans = text.split("**").enumerate().filter(|(_, t)| !t.is_empty())
            .map(|(i, t)| Span { id: next(), text: t.to_string(), is_bold: i % 2 == 1 }).collect();
        Block { id: next(), is_heading, text: text.to_string(), spans }
    }).collect()
}
```

The handler renders `&AboutProps { body: parse_markdown("# Hello\n\nSome **bold** text.") }`.
