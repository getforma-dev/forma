/**
 * A conversation with an agent on a page, in one call: `conversation`. With it `tellPerson` and `askYesOrNo`, for a page
 * that lets the package say things to the person, and `pageTools` for tools that the page runs. The only entry that
 * loads `@getforma/ag-ui`. The server's half is `forma_a2ui::conversation`.
 */
export { conversation, type Conversation, type ConversationOptions, type Outcome } from './conversation/index.js';
export { askYesOrNo, tellPerson, type PersonWords, type YesOrNoWords } from './conversation/person.js';
export { pageTools, type PageTools } from './conversation/tools.js';
