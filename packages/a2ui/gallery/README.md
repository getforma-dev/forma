# The gallery

Every component of the Basic Catalog in each of its states, five surfaces an agent would send, and what the renderer adds around them: what an agent says of a component for a screen reader, a surface that is arriving, one that is not there, and a question of the agent. All on one page. `npm run gallery -w packages/a2ui` serves it under the policy of a `forma-server` page and prints its address. It is a test fixture, and no part of the published package.

`gallery.json` is the one file of data, for this page and for every test, audit and benchmark that needs the same surfaces. Its shape is `{ "version": 1, "entries": [...] }`, and an entry is:

| Field | What it is |
|---|---|
| `id` | Unique, and the `surfaceId` of the entry's messages: `button-disabled` |
| `group`, `page` | `components` with the component's name, `surfaces` with the surface's, or `renderer` with `Accessibility`, `Arriving`, `Status` or `Question` |
| `state` | `default`, `disabled`, `invalid`, `hint`, `loading`, `failed`, `absent`, `empty`, `long`, `rtl`, `hidden`, `filtered`, `arriving`, `incomplete`, `building`, or a word for a setting, such as `chips` |
| `name` | One line for a person |
| `direction` | `rtl` if the entry is meant for a right-to-left text. The page then sets `dir` around the surface |
| `opened` | `true` if the page presses the trigger of the entry's last Modal after drawing, so that its dialog is open |
| `filter` | What the page types into the field over the options of the entry's ChoicePicker after drawing, as a person would. A moment later the picker says how many options are left |
| `ended` | `true` if the run of the entry is over: the page calls `complete()` after the last of its messages. Without it the run is open, and what has not arrived may still come |
| `statuses` | Surfaces that are not there: what `renderStatuses` is given, such as `[{ "messageId": "chart", "status": "building" }]`. A status has no surface and no message, so it has this field. The page draws it with `renderStatuses`, in a place of its own under the entry's surfaces |
| `questions` | What the agent asks: the interrupts that `renderInterrupts` is given. The page draws them in the same place as the statuses, and only writes the answer down |
| `messages` | A2UI 1.0 messages, complete and in order: `createSurface`, `updateComponents`, and `updateDataModel` where there is data |

Each state is in this file once. The audit and the text of the accessibility tree in `e2e/accessibility.spec.ts` go through every entry, and the pictures through every page.

What is drawn also depends on four settings that are not in the data, and that a test or a benchmark which compares with these surfaces has to share. `page.ts` draws with `basicCatalog`, whose Text draws its Markdown, and gives the processor the locale `en-US` and the time zone `UTC`, and the frame the label `Assistant`.

An address under `/media/` is answered by `files.mjs`: `picture-<width>x<height>-<hue>.svg` is a picture, `tone.wav` twelve seconds of sound, `slow-*` never arrives and `missing-*` does not exist. The page also shows upstream's own examples, read from `spec/vendor/a2ui/upstream/catalogs/basic/v1/examples/` and never copied.
