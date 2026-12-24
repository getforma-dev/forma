# Listening to a surface: the check that a person does

The tests read what Chrome tells a screen reader, and an audit finds what a rule can find. Neither hears it. So once before a release, and after a change of `renderer/accessibility.ts`, `focus.ts` or `announce.ts`, one person does this with VoiceOver on a Mac. It takes twenty minutes. What the design decided is D31 in [ARCHITECTURE.md](ARCHITECTURE.md).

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

## What to write down

The date, the versions of macOS and the browser, and for each number "right", "wrong" with what you heard, or "not sure". A wrong one is a ticket. If 5.1, 5.2 or 5.6 is wrong in one browser and right in the other, say so: these rest on what the reader does and not on what the page says.
