/** Helpers for an application's own tests. Never part of a page. */
export { describeView, type ViewNode } from './renderer/describe.js';
export { catalogFromDocument } from './testing/catalog.js';
export { paint, refused } from './testing/paint.js';
export { servedPlace, type PlaceOptions } from './testing/place.js';
export { drawRecording } from './testing/recorded.js';
export { drawSurface, openScreen, type TestScreen, type ScreenOptions, type Which } from './testing/screen.js';
