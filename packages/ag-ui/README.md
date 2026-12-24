# @getforma/ag-ui

Reads the event stream an agent sends to a page, by the AG-UI 1.0 standard. The
base entry has no dependencies.

**Experimental and unpublished.** This package is being built in the open on its
own 0.x line. It is not part of the coordinated Forma release.

| Entry | What it is |
|---|---|
| `@getforma/ag-ui` | The stream reader, its checks and the run store |
| `@getforma/ag-ui/forma` | The run store as Forma signals. Needs `@getforma/core` |
| `@getforma/ag-ui/testing` | Helpers for an application's tests |

The Rust side is [`forma-ag-ui`](../../crates/forma-ag-ui/README.md).

## Use it before the first release

It is not on npm yet. Pack it from a commit you name, and commit the archive to your
application:

```sh
git clone https://github.com/getforma-dev/forma.git && cd forma
git checkout <commit>
npm ci --ignore-scripts
npm run build
mkdir -p <application>/vendor
npm pack --pack-destination <application>/vendor -w packages/ag-ui
cd <application>
npm install ./vendor/getforma-ag-ui-0.1.0.tgz
```

The base entry needs nothing else. `@getforma/ag-ui/forma` also needs
`@getforma/core` 3.2 or later.
npm cannot install one folder of a git repository, so a git address does not work here.
