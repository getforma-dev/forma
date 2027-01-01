// The place of a page as a server writes it, for the markup of a test that opens a whole page with `conversation`.

export interface PlaceOptions {
  /** What the application calls the frame around each surface: `Setup::label` of the server. "Assistant" without one. */
  label?: string;
  /** The id of the thread. Without one, an id that is made of the name as a server makes it. */
  threadId?: string;
  /**
   * Whether the thread has a screen that the document does not show, which is so for every page that a test draws no
   * surface into: the page then asks its agent for the thread and for the screen when it opens. `false` is a thread
   * with nothing to ask for, whose page opens without a request.
   */
  screen?: boolean;
}

/** As a server escapes the value of an attribute. */
const attribute = (text: string): string => text.replaceAll('&', '&amp;').replaceAll('"', '&quot;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');

/**
 * The HTML of the place `name` as `Conversations::serve` of `forma-a2ui` writes it into a page: the element that the
 * page gives to `conversation` as `place`, and in it the mark with the thread and the label. Put it into the markup of
 * a test in place of writing the mark by hand:
 *
 * ```ts
 * document.body.innerHTML = `<main>${servedPlace('shelf', { label: 'Shed' })}<p id="notice" role="status"></p></main>`;
 * ```
 *
 * No surface is drawn in it: a server draws with compiled views, which a test of the page does not have. So the page
 * asks for its screen when it opens, as a page does whose server could not draw, and the agent of the test answers
 * that with `paint(...)`.
 */
export function servedPlace(name: string, { label = 'Assistant', threadId = `${name}.1f`, screen = true }: PlaceOptions = {}): string {
  return `<div data-forma-place="${attribute(name)}"><template data-forma-thread="${attribute(threadId)}" data-label="${attribute(label)}"${screen ? ' data-more' : ''}></template></div>`;
}
