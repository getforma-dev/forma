/** What `@getforma/a2ui/inspector` is in a production build: nothing. A build for development asks for the condition `development`, as the Forma build does in watch mode. */
import type * as Development from './inspector.js';

const absent = (name: string): never => {
  throw new Error(`${name} of @getforma/a2ui/inspector is only in a build for development. Resolve packages with the condition "development".`);
};

export const inspect: typeof Development.inspect = () => () => {};
export const readRecording: typeof Development.readRecording = () => absent('readRecording');
export const replay: typeof Development.replay = () => absent('replay');
