/**
 * A conversation with an agent on a page, in one call: `conversation`. With it `tellPerson`, `askPerson` and
 * `askYesOrNo`, for a page that lets the package say things to the person, `showTalk` for what was said and the field
 * to talk, and `pageTools` for tools that the page runs. The only entry that loads `@getforma/ag-ui`. The server's half is `forma_a2ui::conversation`.
 */
export { conversation, type Conversation, type ConversationOptions, type Outcome } from './conversation/index.js';
export { askPerson, askYesOrNo, showTalk, tellPerson, type AskOptions, type AskWords, type PersonWords, type TalkParts, type TalkWords, type YesOrNoWords } from './conversation/person.js';
export { pageTools, type PageTools } from './conversation/tools.js';
