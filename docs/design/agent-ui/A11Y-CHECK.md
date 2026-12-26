# Listening to a surface: the check that a person does

The tests read what Chrome tells a screen reader, and an audit finds what a rule can find. Neither hears it. So once before a release, and after a change of `renderer/accessibility.ts`, `focus.ts` or `announce.ts`, one person does this with VoiceOver on a Mac. It takes twenty minutes, and five more for part 6 after a change of `packages/a2ui-data/src/Table.tsx`, `Figure.tsx` or `data.css`. What the design decided is D33 in [ARCHITECTURE.md](ARCHITECTURE.md).

## Before you start

1. In the repository run `npm run build -w packages/a2ui`, then `node packages/a2ui/e2e/listen.mjs`. Open the address that it prints, in Safari. If there is time, do the parts marked with a star in Chrome too.
2. If only links and fields take the Tab key in Safari, turn on "Press Tab to highlight each item on a webpage" in its settings, under Advanced.
3. Turn VoiceOver on with Command and F5. **VO** below means Control and Option together.
4. Close your eyes, or turn the screen away. If you have to look, write down where.

The words that VoiceOver adds differ from version to version: "edit text" or "text field", "dimmed" or "unavailable". What is in quotation marks here has to be there. Note each place where it is not, where something is said twice, and where you did not know what to do.

## The check

| # | Do | Hear |
|---|---|---|
| **1** | **Find the form** (2 minutes) | |
| 1.1 | Press VO and U, and choose Landmarks with the arrow keys | "Travel helper". It is the only region. There is no landmark that the agent made |
| 1.2 | Go there, and read on with VO and the right arrow | "Travel helper", "Book a trip", then the first field |
| **2** | **Fill it in with the Tab key** (6 minutes) * | |
| 2.1 | Tab to the first field | "Your name", then "As it is in your passport" and "Enter your name". It is not called invalid yet |
| 2.2 | Type a letter, delete it, and go on with Tab | The name of the next field, "Day", and after it once "Enter your name" |
| 2.3 | Go back with Shift and Tab | "Your name", now "invalid", with both sentences |
| 2.4 | Type your name, slowly | Only your letters. Nothing talks over them |
| 2.5 | Tab to the day, and enter one | "Day", then the month, the day and the year, each by itself |
| 2.6 | Tab to the city, and type `ber` in the field | "City" and that it is a search field. When you stop typing: "2 of 12" |
| 2.7 | Tab to the options, and choose one with the space key | "Berlin" or "Bern", and that it is one of a group with the name "City" |
| 2.8 | Tab on, and press the right arrow | "Ways to travel", "Train", "selected", "tab". After the arrow "Plane", "selected" |
| 2.9 | Tab to the slider, and press the right arrow twice | "Bags", "1", then "2" and "3" |
| **3** | **A button that is disabled** (2 minutes) | |
| 3.1 | Leave the box of the terms empty. Tab to the last button | "Send", "dimmed", and the reason: "Accept the terms first" |
| 3.2 | Press the space key | Nothing happens |
| 3.3 | Go back to the box, check it with the space key, and go to the button again | "Send", without a reason |
| 3.4 | Press it | "It is sent" |
| **4** | **A dialog** (3 minutes) * | |
| 4.1 | Go to "More details" and press it | "More details" and that it is a dialog |
| 4.2 | Press Tab three times | "Close", "Remark", and then "Close" again |
| 4.3 | Try to read past its end with VO and the right arrow | None of the form that is behind it |
| 4.4 | Press Escape | "More details", the button that you pressed |
| **5** | **The agent changes something while you work** (8 minutes) * | For each: press the button above the form, then go to the field "Your name" within five seconds and stay there |
| 5.1 | "Paint everything again". Type while it happens | You are still in the field, what you typed is there, and you can go on typing. Once, when you pause: "Travel helper: new content" |
| 5.2 | "Send fifty updates". Do nothing | A first sentence such as "1 of 50 trips compared", and then only "All 50 trips are compared". Not fifty |
| 5.3 | "Add an offer". Do nothing | "Travel helper: new content", once |
| 5.4 | Find the offer: read on with VO and the right arrow from the last button | "An offer: Porto for 90 euros" |
| 5.5 | "Take the name away" | "Travel helper". You are not at the top of the page: the next Tab goes to "Day" |
| 5.6 | "Write a long answer". Do nothing for half a minute | "Here is what the agent found" and a first train, and then, every few seconds, only the trains that were added. Never "Here is what the agent found" again |
| **6** | **A table and a figure of Forma Data** (5 minutes) * | Run `npm run gallery -w packages/a2ui-data`, and open the address that it prints with `?page=Table` after it |
| 6.1 | Read from the top with VO and the right arrow, into the second surface | "Parcels by depot, week 50", then "A press on a column heading sorts by it.", and that it is a table of 6 columns and 6 rows |
| 6.2 | Go into the table with VO, Shift and the down arrow. Move along the headings with VO and the right arrow | "Depot", "button". At "Parcels": "descending", or "sorted descending". No heading says "percent" or "EUR", and none says an arrow or a triangle |
| 6.3 | Go down one row with VO and the down arrow, and along it | "Northgate", then each value with its heading: "Share, 28.4%", "Parcels, 12,840", "Revenue, €51,360.50" |
| 6.4 | Go to the row "Eastfield", and to its "Revenue" | "no value". Not "dash", not "0", and not silence |
| 6.5 | Go back to the heading "Revenue" and press VO and the space key | Nothing is read out, and the rows have not moved: the page asked the application and the gallery does not answer. Under the table stands what was asked: `sort_rows {"by":"revenue","descending":true}` |
| 6.6 | Make the window as narrow as it goes, and press Tab until the table has the focus | "Parcels by depot, week 50", "region". The left and right arrows move the table, and the names of the depots stay in sight |
| 6.7 | Open the same address with `?page=Figure`. Read the first surface | "Parcels delivered", "48,210", "up 6.4% from week 49 (45,310)", then when it was read. No arrow is read out |
| 6.8 | Read the ninth, "Nothing at its path yet" | "Parcels delivered", "no value" |

## What the tests answer now, and what they do not

Since FORMA-534 the browser tests run in WebKit and Firefox too. They read no screen reader in those two: what is heard there is still for this check. What the page does at these steps is held in WebKit by a test, with Option and Tab for the Tab key of step 2:

| # | What a test holds in WebKit | Test |
|---|---|---|
| 2.5 | A person who went to the day with the Tab key is in it after the agent painted the surface again. Before, the page did not know that they were there | `packages/a2ui/e2e/repaint-focus.spec.ts` > "a full paint that brings the same component again leaves a person in it, whatever kind of control it is" |
| 2.7 | The Tab key finds the options that the filter leaves, also when it hides the chosen one. Before, it went past all of them | `packages/a2ui/e2e/choice-picker.spec.ts` > "the filter shows what holds the typed text in any case, and changes nothing that is chosen" |
| 2.9 | The arrow keys move a slider, also one without steps | `packages/a2ui/e2e/slider.spec.ts` > "without steps an arrow key moves it by a hundredth of the range, however short that is, and from right to left the other way" |
| 4.2, 4.4 | Tab goes round in the dialog, and Escape goes back to what opened it | `packages/a2ui/e2e/modal.spec.ts` > "a person with only a keyboard opens it, goes round in it, closes it, and is where they were" |

- At 2.5 Safari takes the digits of a date in its own way: after two digits it stays in the part, and the right arrow goes on to the next.
- At 4.4 a dialog that was opened with the mouse goes back to its button too. Safari gives a button that is pressed no focus, so where two buttons open one dialog the person is at the first of them.

## On an iPhone

The tests run Safari's engine on a Mac, with a mouse and a keyboard. An iPhone has another control for a date, a keyboard on the screen, and a finger. So a person does these five steps on a real one, without VoiceOver. They take two minutes, once the phone can open the pages. Do them before a release, and after a change of `renderer/focus.ts`, `gestures.ts`, `dialog.ts`, `adopt/surfaces.ts` or `basic/Slider.tsx`. Any page with these parts will do.

| # | Do | See |
|---|---|---|
| I.1 | On a slow connection, open a page whose form the server drew. Tap a text field and type before the script has run, and go on typing | What you typed stays, and so does the keyboard |
| I.2 | Pick a date with the wheel, press Reset in it, and pick another | The field shows the first date, nothing, and then the other |
| I.3 | Drag a slider that has no steps and no number yet. On another one like it, tap only the label | The drag shows a number that follows the finger. The tap on the label shows none |
| I.4 | Open a dialog that has a text field, tap the field, and type with the keyboard on the screen up | The field and the button "Close" stay in sight |
| I.5 | In a list of choices with a filter, type in the filter while an answer of the agent arrives | The keyboard stays open, and your letters are all there |

## What to write down

The date, the versions of macOS or iOS and of the browser, and for each number "right", "wrong" with what you heard, or "not sure". A wrong one is a ticket. If 5.1, 5.2 or 5.6 is wrong in one browser and right in the other, say so: these rest on what the reader does and not on what the page says.
