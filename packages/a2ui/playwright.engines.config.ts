import { defineConfig } from '@playwright/test';
import all from './playwright.config.js';

// What can differ between engines, in Firefox and WebKit: the part of `npm run test:engines` that every pull request
// runs beside Chromium (the job `agent-ui-engines` of CI). `npm run test:engines:differ` runs it.
//
// The table "Three engines" in docs/design/agent-ui/CONFORMANCE.md says which file is here and why, and
// scripts/agent-ui-engines.test.mjs holds the two together. Not here: what no engine can do in another way (the engine,
// the kernel, the bounds, upstream's cases), what reads Chrome's own protocol, and the comparison of server and browser,
// which takes as long as the rest.
export const DIFFER = [
  // The takeover of what a server drew.
  'adoption', 'adoption-gallery', 'pattern-file', 'conversation-pattern', 'drawn-again',
  // The focus and the keyboard.
  'focus', 'repaint-focus', 'second-tab', 'button', 'check-box', 'choice-picker', 'tabs', 'list-keys',
  // Dialogs, and the forms for an agent's questions and what runs a page's tools as files that come later.
  'modal', 'approval', 'ask-person', 'page-tools',
  // Dates and numbers.
  'date-time-input', 'slider',
  // Text in fields.
  'text-field', 'controls', 'field-rules', 'entered',
  // Media, streams, the policy, and a redirect that the browser follows.
  'media', 'streaming', 'policy', 'signed-out',
  // The look, also from right to left and on paper, a page in another language, and the sign that a request is on its way.
  'style', 'layout', 'language', 'working', 'print',
];

export default defineConfig({
  ...all,
  projects: (all.projects ?? []).filter(({ name }) => name === 'firefox' || name === 'webkit').map(project => ({ ...project, testMatch: DIFFER.map(name => `**/${name}.spec.ts`) })),
});
