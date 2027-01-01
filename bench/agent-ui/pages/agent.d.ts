/** What the page of a contestant is given in place of an agent: `measure.js`. */
export interface Agent {
  /** The page calls it once, when it could take the first message. */
  connect(send: (messages: any[]) => void): void;
}
