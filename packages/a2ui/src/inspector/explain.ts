// What each thing that can go wrong means, for a developer who has not read the two standards.
import type { ReportCode } from '../engine/errors.js';

const REPORTS: Readonly<Record<ReportCode, string>> = {
  VALIDATION_FAILED: 'The agent sent something that the standard or the catalog does not allow at this place. The message was not applied. Compare the value there with what the catalog asks for.',
  UNALLOWED_PARENT: 'The catalog does not allow this component inside the one that names it.',
  UNALLOWED_CHILD: 'The catalog does not allow this child here.',
  INTEGRITY_ERROR: 'The message does not fit what is on the page: a surface or a component that is not there, is there twice, or was named and never sent.',
  CATALOG_NOT_FOUND: 'The page was not built with the catalog that the message names. Compare its id with the ids that the page has.',
  CATALOG_ERROR: 'The page could not read one of its own catalogs.',
  EXPRESSION_ERROR: 'A template with ${...} cannot be read.',
  EXECUTION_ERROR: 'Code of the page threw: a component, a function of a catalog, or a listener. What it threw is under "detail".',
  INVALID_FUNCTION_CALL: 'A function was called with arguments that the catalog does not allow, or where it may not be called.',
  UNKNOWN_FUNCTION: 'No catalog of the page has a function of that name.',
  RECURSION_LIMIT_EXCEEDED: 'Something is larger or deeper than a surface may be, so it was not drawn, or not applied.',
  DATA_ERROR: 'A path into the data cannot be read or written.',
  INVALID_ACTION: 'What a component does when it is pressed cannot be sent.',
  INVALID_RESERVED_KEY: 'A name that starts with "@" is one that the standard does not have.',
  UNKNOWN_COMPONENT_TYPE: 'The catalog has no component of this type, so nothing is drawn in its place.',
  CYCLIC_REFERENCE: 'A component is inside itself, so it is not drawn there again.',
};
export const REPORT_CODES: ReadonlySet<string> = new Set(Object.keys(REPORTS));

const STATUSES: Readonly<Record<string, string>> = {
  open: 'The run is still open.',
  finished: 'The run came to its end.',
  failed: 'The agent said that the run failed.',
  rejected: 'The run did not begin, or its stream broke a rule. The failure says which.',
  truncated: 'The stream ended before the run did. The server, a proxy or the connection closed it, so what was still to come is missing.',
  aborted: 'The page stopped the run.',
  refused: 'A run was already open on this client, so nothing was sent. Wait for the one before, or stop it.',
};

const FAILURES: Readonly<Record<string, string>> = {
  http: 'The server answered with something else than an event stream. Its status and its code say why.',
  network: 'The request did not reach the server, or was not allowed to: the address must be on the page\'s own origin.',
  timeout: 'Nothing came for longer than the page waits.',
  limit: 'The stream is larger than the page reads. "limit" names the cap, which createAgUiClient takes under limits.',
  malformed: 'An event, or the request, is not what the standard describes. The message names the place.',
  protocol: 'The events came in an order that the standard does not allow. "rule" names it, and the last event before the end is the one before the fault.',
  'run-error': 'The agent sent RUN_ERROR. The message and the code are the agent\'s.',
  internal: 'Code of the page threw while the run was read.',
};

/** What a server with `forma-ag-ui` and `forma-a2ui` answers a request or ends a run with, by its code. */
const SERVER: Readonly<Record<string, string>> = {
  A2UI_CATALOG_MISMATCH: 'The server has none of the page\'s catalogs. After a release the person has to load the page again.',
  INTERRUPT_ANSWERED: 'The question was answered already, and with another answer.',
  INTERRUPT_NOT_PENDING: 'The server has no such question open. Another tab may have answered it.',
  INTERRUPT_UNCOVERED: 'The agent waits for an answer to each of its questions, and this request leaves one out.',
  INTERRUPT_REPEATED: 'One question is answered twice in the request.',
  INTERRUPT_EXPIRED: 'The time for the answer is over. The question can still be cancelled.',
  INTERRUPT_STATUS: 'An answer has a status that is neither "resolved" nor "cancelled".',
  THREAD_BUSY: 'Another run is open on this thread. Try again in a moment.',
  THREAD_CHANGED: 'Another run changed the thread in the meantime. Try again.',
  THREAD_NOT_SAVED: 'The run ended, and the server did not keep it.',
  THREAD_NOT_YOURS: 'The request names a thread of another person. The page was opened under another sign-in: the person has to load it again.',
  STATE_UNREADABLE: 'The thread holds a state that this release of the application cannot read. The server took nothing, so nothing was saved over it.',
  STATE_NOT_SHOWN: 'The agent changed the state of the thread and did not show it, so it was not saved. The server\'s log says the same.',
  REPLY_FAILED: 'The code of the agent gave an error. The server\'s log has the reason.',
  TOO_LARGE: 'The state, or a surface with all of its data, is larger than a page reads. The server kept what it had before.',
  STORE_FAILED: 'The server could not read or write the thread.',
  RUN_ID_USED: 'A run had this id before. Each request needs a new one.',
  RUN_TOO_LARGE: 'The run would have sent more than a page reads of one response, so the server ended it. The page and the thread have what came until then.',
  KEPT_TOO_LARGE: 'The run kept more under one name than a thread keeps, so nothing of the run was saved.',
  RUN_ABANDONED: 'The code of the agent ended without closing the run.',
  STATE_REFUSED: 'The server does not take the state that the page sent.',
  TOOL_RESULT_REFUSED: 'The server does not wait for the result of this tool call.',
  TOOL_RESULT_INVALID: 'The result of the tool call is not what the agent asked for.',
  TOO_MANY_REQUESTS: 'The person made more requests than the server takes in a minute.',
  TOO_MANY_RUNS: 'The person has as many runs open as the server allows. An answer counts as open until the page has read it to its end.',
  BODY_TOO_LARGE: 'The request is larger than the server takes. The history is the server\'s, so the page need not send all of it.',
  BUDGET_SPENT: 'The person has used what the server allows for now.',
  INVALID_INPUT: 'The server could not read the request.',
  NO_OWNER: 'The server does not know whose request this is. The person has to sign in, or the session is over.',
  CROSS_SITE: 'The browser says that the request came from another site. The page and the agent must have one origin.',
  METHOD_NOT_ALLOWED: 'A run is asked for with POST, and this request had another method.',
  NOT_JSON: 'The content type of the request is not application/json.',
  MALFORMED_JSON: 'The body of the request is not JSON.',
  TOO_COMPLEX: 'The request nests too deep, or holds too many values.',
  BODY_UNREADABLE: 'The connection broke before the whole request was there.',
  BODY_TOO_SLOW: 'The request took longer to arrive than the server waits.',
  MESSAGE_ID_USED: 'Another message of the thread has this id. Each new message needs its own.',
};
/**
 * Why a press was not taken. No answer of a `Conversation` has one of these: they are in its log and in `turn.refused()`, and
 * the page gets `PRESS_REFUSED`. An agent that is written by hand may end a run with one.
 */
const PRESSES: Readonly<Record<string, string>> = {
  ACTION_MALFORMED: 'What the page sent for a press is not what the standard describes.',
  ACTION_NOT_ISSUED: 'The server never sent a component with this action, or has replaced it since.',
  ACTION_CONTEXT: 'The context of the action has not the entries that its component names.',
  ACTION_CATALOG_NOT_FOUND: 'The server does not have the catalog of the component that was pressed.',
  ACTION_REPEATED: 'The server took this press before.',
};
/** What the reader of `@getforma/ag-ui` says itself, where the server gave no code. */
const READER: Readonly<Record<string, string>> = {
  REDIRECTED: 'The request was redirected and got no run there, as with a sign-in that has ended. With a status, that is the answer of the other address. Without one, no answer came that a page may read: a browser refuses a redirect to another origin. Have the agent\'s route answer 401 and not a redirect.',
};
export const failureCodes: ReadonlySet<string> = new Set([SERVER, PRESSES, READER].flatMap(Object.keys));

const WARNINGS: Readonly<Record<string, string>> = {
  stripped: 'A member that the standard does not have was removed from an event.',
  'dropped-event': 'An event of a type that this version does not know was left out.',
  'unreduced-event': 'No event family of the page reads this event, so it had no effect. Add its family to createAgUiClient, or read it in onEvent.',
  'patch-not-applied': 'A change did not fit what the page holds, so the page has another state than the agent. The next run should send all of it.',
  'not-an-activity': 'An event changes an activity that the page does not have.',
  'not-a-text-message': 'An event adds text to a message that is no text message.',
  'metadata-too-deep': 'Metadata nests too deep and was left out.',
  'metadata-not-placed': 'Metadata belongs to nothing that the page has.',
  'reopened-otherwise': 'A tool call came again with another name or another message.',
  'not-an-assistant-message': 'A tool call names a message that is not the agent\'s.',
  'tool-call-not-kept': 'Arguments came for a tool call that the page does not have.',
  'content-too-deep': 'The result of a tool nests too deep.',
  'result-without-a-call': 'A result came for a tool call that the page does not have.',
  'already-answered': 'The tool call has a result already.',
  'not-the-result-of': 'A message with the id of the result is something else.',
  'newer-version': 'The agent speaks a newer version of AG-UI. What is new in it was left out.',
  'unreadable-version': 'The agent names a version of AG-UI that cannot be read.',
};
export const isKnownWarning = (name: string): boolean => Object.hasOwn(WARNINGS, name);

const said = (table: Readonly<Record<string, string>>, name: unknown): string => (typeof name === 'string' && Object.hasOwn(table, name) ? table[name] as string : '');

export const aboutReport = (code: string): string => said(REPORTS, code);
export const aboutStatus = (status: string): string => said(STATUSES, status);
export const aboutFailure = ({ kind, code }: Readonly<Record<string, unknown>>): string => {
  const press = kind === 'run-error' && said(PRESSES, code);
  return press ? `The agent did not take a press. ${press}` : said(SERVER, code) || said(READER, code) || said(FAILURES, kind);
};
export const aboutWarning = (warning: string): string => said(WARNINGS, warning.split(':')[0]);
