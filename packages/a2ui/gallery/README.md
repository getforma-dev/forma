# The gallery

Every component of the Basic Catalog in each of its states, and five surfaces an agent would send, on one page. `npm run gallery -w packages/a2ui` serves it under the policy of a `forma-server` page and prints its address. It is a test fixture, and no part of the published package.

`gallery.json` is the one file of data, for this page and for every test, audit and benchmark that needs the same surfaces. Its shape is `{ "version": 1, "entries": [...] }`, and an entry is:

| Field | What it is |
|---|---|
| `id` | Unique, and the `surfaceId` of the entry's messages: `button-disabled` |
| `group`, `page` | `components` with the component's name, or `surfaces` with the surface's |
| `state` | `default`, `disabled`, `invalid`, `loading`, `failed`, `absent`, `empty`, `long`, `rtl`, or a word for a setting, such as `chips` |
| `name` | One line for a person |
| `direction` | `rtl` if the entry is meant for a right-to-left text. The page then sets `dir` around the surface |
| `opened` | `true` if the page presses the trigger of the entry's last Modal after drawing, so that its dialog is open |
| `messages` | A2UI 1.0 messages, complete and in order: `createSurface`, `updateComponents`, and `updateDataModel` where there is data |

What is drawn also depends on four settings that are not in the data, and that a test or a benchmark which compares with these surfaces has to share. `page.ts` gives Text the view `richText`, the processor the locale `en-US` and the time zone `UTC`, and the frame the label `Assistant`.

An address under `/media/` is answered by `files.mjs`: `picture-<width>x<height>-<hue>.svg` is a picture, `tone.wav` twelve seconds of sound, `slow-*` never arrives and `missing-*` does not exist. The page also shows upstream's own examples, read from `spec/vendor/a2ui/upstream/catalogs/basic/v1/examples/` and never copied.
