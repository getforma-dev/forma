# Vendored standards

The agent UI packages implement two outside standards. Their specifications,
schemas and test suites are copied here at pinned commits, so the code is
generated and tested against the exact upstream text, offline.

| Folder | Standard | Source | License |
|---|---|---|---|
| [`a2ui/`](a2ui/PROVENANCE.json) | A2UI 1.0: what a screen made by an agent looks like as data | [a2ui-project/a2ui](https://github.com/a2ui-project/a2ui) | Apache-2.0, in [`a2ui/upstream/LICENSE`](a2ui/upstream/LICENSE) |
| [`ag-ui/`](ag-ui/PROVENANCE.json) | AG-UI 1.0: the event stream between an agent and a page, and the sources of the middleware that defines how A2UI travels inside it | [ag-ui-protocol/ag-ui](https://github.com/ag-ui-protocol/ag-ui) | MIT, in [`ag-ui/upstream/LICENSE`](ag-ui/upstream/LICENSE), with the notices of the specification pages in [`docs/LICENSE`](ag-ui/upstream/docs/LICENSE) and of the middleware in [`middlewares/a2ui-middleware/LICENSE`](ag-ui/upstream/middlewares/a2ui-middleware/LICENSE) |

Each folder holds:

- `PROVENANCE.json`: the repository, the commit, the license, and which upstream paths are copied.
- `MANIFEST.sha256`: one checksum per file. `shasum -a 256 -c MANIFEST.sha256` reads it too.
- `upstream/`: the files, under the paths they have upstream.

## Rules

1. **Never edit a file under `upstream/`.** A difference we want is an entry in
   the Forma profile, not a change here.
2. **Nothing here runs.** The copied files are data: schemas, text and test
   cases. No package manifest is copied, so no tool can install from this folder.
3. **Nothing here ships.** No npm package or crate includes this folder.
4. **The pin moves on purpose.** A new commit is a reviewed change, made with
   the steps of [`UPSTREAM.md`](../../docs/design/agent-ui/UPSTREAM.md).
5. **An edit inside a version counts as a new minor version.** Upstream still edits
   its 1.0 schemas after the stable label. When a 1.0 schema changed, or a newer
   version folder appeared, the pin does not move until a decision on the report
   is recorded. A change of formatting alone does not count.
6. **Generated code keeps the upstream license.** An npm package or crate that
   ships files generated from these sources also ships the license text and
   copyright notices of those sources, and each generated file names its source.
   For one that has no place for that, JSON or a text a model reads, the
   [generator's README](../../scripts/agent-ui-codegen/README.md) does.
   FORMA-537 checks the packed files before the first release.

## Commands

```sh
node scripts/agent-ui-vendor.mjs                                 # verify every file, offline
node scripts/agent-ui-vendor.mjs --write a2ui --from <checkout>  # copy the pinned commit from a local clone
node scripts/agent-ui-vendor.mjs --write a2ui --from <checkout> --at <commit>  # move the pin, then copy
node scripts/agent-ui-sync.mjs a2ui                              # what changed on upstream's default branch
node scripts/agent-ui-sync.mjs a2ui --rehearse                   # and what that would do to us
node scripts/agent-ui-sync.mjs ag-ui <commit, tag or branch>     # what changed at one reference
```

The report lists the schema definitions, conformance cases, texts and bridge
sources that differ, and ends with the decision rule 5 asks for. A rehearsal
puts the fetched files in a copy of this repository, and runs our generators
and conformance gates there. A
[weekly workflow](../../.github/workflows/agent-ui-upstream.yml) writes it to one
open issue for both standards, and adds a comment when the decision changes. A
comparison that fails is named in the issue and fails the workflow run. The report also compares the upstream packages we
test against ([`agent-ui-packages.json`](../../scripts/agent-ui-packages.json))
with npm, and the weekly one gives the state of the upstream discussions in
[`agent-ui-watch.json`](../../scripts/agent-ui-watch.json). Nothing it fetches is installed or run, and it never moves a pin.
