# Taking in an upstream update

A2UI and AG-UI go on changing. This page is what to do when they did (FORMA-538). It is written from the first update we took, A2UI `c2e13e5a` of 2026-12-23.

## 1. Read the report

Each Monday a [workflow](../../../.github/workflows/agent-ui-upstream.yml) compares both standards with our pins and updates one issue, "Agent UI standards: upstream report". When something is newer, it also rehearses the update in a copy of this repository, and the top of the report says what it would do to us. The rehearsal has no browser: it runs the generators, the type check and the gates G1 and G2. The report names each new, changed or removed case that only the other checks of section 5 run. To see the same at any time (about a minute):

```sh
npm ci --ignore-scripts && npm run build -w packages/core && cargo fetch --locked
node scripts/agent-ui-sync.mjs a2ui --rehearse        # or: ag-ui. A commit, tag or branch may follow the name
```

| The report says | Who acts |
|---|---|
| **No decision needed** | Anyone: sections 2 to 4 |
| **Work needed** | Anyone, but the change that moves the pin also does what the top of the report lists |
| **Decision needed** | A maintainer first. A 1.0 schema changed, or there is a newer version. The decision is recorded on the issue or in [README.md](README.md), section 7 |
| **Decision not known** | A comparison or a rehearsal failed. The report names the reason. Repair that first |
| An upstream discussion has closed | A maintainer looks at the addition it touches, which the report names. This stands at the top of the report. It is not posted as a comment, because GitHub does not always answer when we ask |

## 2. Move the pin

Start from a clean checkout. Set the standard and the full commit id from the report. Nothing that is fetched here runs.

```sh
standard=a2ui; repository=https://github.com/a2ui-project/a2ui        # or: ag-ui, https://github.com/ag-ui-protocol/ag-ui
commit=<full commit id>
clone=$(mktemp -d); git init --quiet "$clone" && git -C "$clone" fetch --quiet --depth 1 "$repository" "$commit"
node scripts/agent-ui-vendor.mjs --write "$standard" --from "$clone" --at "$commit"
node scripts/agent-ui-citations.mjs                # line numbers in our documents. Once, before the first commit
node scripts/agent-ui-codegen/index.mjs
node scripts/agent-ui-codegen/basic.mjs
node scripts/agent-ui-codegen/a2ui-corpus.mjs
node scripts/agent-ui-profile.mjs --fit            # counts, and cases that are gone
```

A command that stops names the place. `index.mjs` stops at a schema it cannot read, and the change is then in `scripts/agent-ui-codegen/` or `packages/a2ui/src/build/`. `--fit` prints what the profile cannot answer, such as a new suite.

## 3. What needs a person

| Look at | Because |
|---|---|
| Each changed heading the report names, in `git diff spec/vendor` | A rule can change in the text alone. No case and no schema shows it |
| Each citation that `agent-ui-citations.mjs` asks to read again | The line it stood on was edited |
| `git diff docs/design/agent-ui/profile.json` | A new case gets the answer of its suite. Name it in an entry of its own when another ticket or another answer fits better |
| Each case that the report says the profile leaves out by name | No gate runs it. [PROFILE.md](PROFILE.md) says what reopens its entry |
| Each case that the report says a rehearsal cannot run | Only section 5 shows whether it passes: the browser tests for the renderer, the whole crate for the validator |
| Each case that fails | Follow upstream, or leave the case out in the profile with a reason and what reopens it. Never through a pending list |
| "passes and checks little" | Read the case, then add its name to `weak.json` beside the harness |
| [SECURITY.md](SECURITY.md), section 6 | A cap we chose may have become upstream's |
| `git grep <the old commit id>` | Links in our documents |

After an edit of the profile: `node scripts/agent-ui-profile.mjs --write`. The numbers in `scripts/agent-ui-profile.test.mjs` are pinned on purpose. Change them by hand, and compare them with the counts in the report.

## 4. The development packages

[`agent-ui-packages.json`](../../../scripts/agent-ui-packages.json) lists two upstream packages that only our tests use. Take a release only when it is not later than a commit at which the report finds no change against our pin. First check that nothing in it runs at install: `npm view <name>@<version> scripts` names no `preinstall`, `install` or `postinstall`.

```sh
# After changing the version in scripts/agent-ui-packages.json, and for @ag-ui/client in e2e/agent-ui/package.json too:
(cd e2e/agent-ui && npm install --package-lock-only --ignore-scripts && npm ci --ignore-scripts)
grep -c hasInstallScript e2e/agent-ui/package-lock.json        # 0
node scripts/a2ui-upstream-verdicts.mjs                        # asks @a2ui/web_core again. Read the diff
```

## 5. Check, and open the pull request

```sh
npm run build && npm run typecheck -w packages/ag-ui -w packages/a2ui
npm test -w packages/ag-ui -w packages/a2ui                    # gates G1 and G2, the halves in the browser's language
cargo test --locked -p forma-ag-ui -p forma-a2ui --all-features
node --test scripts/agent-ui-*.test.mjs && node scripts/agent-ui-size.mjs
node --test e2e/agent-ui/*.test.mjs
npm run test:browser -w packages/a2ui
node scripts/agent-ui-sync.mjs "$standard" "$commit"           # "no change"
```

The pull request says which cases are new, what each side does with them, and what was changed by hand. To go back, revert it.

## The updates we took

| Update | What it brought | Changed by hand | Time |
|---|---|---|---|
| A2UI `1dec625a` to `c2e13e5a`, 2026-12-24 | Four cases, three of them on the cap on drawn nodes. A stricter safety check for `regex`, in the text only. No schema | The error code of that cap, one line in the engine and one in the validator, and the tests that expected the old one. The ticket of the three cases, one name in each `weak.json`, the pinned counts, one row of SECURITY.md. The `regex` text is not taken over yet: [PROFILE.md](PROFILE.md) says so | The commands of section 2: 10 seconds. By hand: 10 minutes. The checks of section 5: 5 minutes |
| `@ag-ui/client` 1.0.5 to 1.0.7, `@a2ui/web_core` 0.18.0 to 0.19.1, 2026-12-24 | The client no longer depends on `@protobuf-ts/protoc`. The validator gives the same answer to all 27,469 messages | Nothing | 4 minutes |
