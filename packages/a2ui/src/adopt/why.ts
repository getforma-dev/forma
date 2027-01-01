// What a developer is told when a page did not keep what a server drew: one line on the console for each frame, in a
// build for development only. A production build has none of these words: `surfaces.ts` names this file only where the
// build's flag says development, and a bundler leaves the rest out.
import type { Served } from './surfaces.js';

/** What the two sides drew with. The server's stand in the block beside the frame. */
export interface Settings {
  readonly locale: unknown;
  readonly timeZone: unknown;
  readonly mediaOrigins: unknown;
}

/** What more there is to say of a refusal. */
export interface Detail {
  /** For `settings`: what each side has. */
  readonly server?: Settings;
  readonly page?: Settings;
  /** For `html`: what core said when it refused the nodes, or what of the frame is not as a server writes it. */
  readonly found?: unknown;
}

/** A setting, as each side names it, and where each side sets it. */
const SETTINGS: readonly (readonly [key: keyof Settings, name: string, where: string])[] = [
  ['mediaOrigins', 'the media origins', 'The server has them from `Options::media_origins`, and without it from `Setup::origin` alone. The page has them from `mediaOrigins` of `conversation`, and without it its own origin alone.'],
  ['timeZone', 'the time zone', 'The server has it from `Options::time_zone`, and the page from `timeZone` of `conversation`. A page that names none takes the server\'s.'],
  ['locale', 'the language', 'The server has it from `Setup::locale`, and the page from the `lang` of its `<html>`.'],
];

/** What core says of the nodes that it did not take, by its code. */
const CORE: Readonly<Record<string, string>> = {
  FORMA_E_HYDRATE_NODE: 'an element or a text stands where the page draws another',
  FORMA_E_HYDRATE_MARKER: 'a mark that a server writes around a part of the HTML is missing, or is another',
  FORMA_E_HYDRATE_STRUCTURE: 'the elements are not the ones that the page draws',
  FORMA_E_HYDRATE_VALUE: 'a text, an attribute or what a field holds says something else than the page draws',
  FORMA_E_HYDRATE_LIST_COUNT: 'a list has another number of rows than the page draws',
  FORMA_E_HYDRATE_KEY: 'the rows of a list have other keys than the page gives them',
};

const shown = (value: unknown): string => (value === undefined || value === null ? 'none' : JSON.stringify(value));
/** As the takeover compares them: a list of origins as a set. */
const same = (one: unknown, other: unknown): boolean => (Array.isArray(one) && Array.isArray(other)
  ? new Set(one).size === new Set(other).size && one.every(each => other.includes(each)) : (one ?? undefined) === (other ?? undefined));

const LOST = 'so what a person typed there before the script ran is lost';

/** The sentences for one frame: what happened, then what to do. `later` is no refusal: the page had kept the nodes, and core let go of them. */
export function why(surfaceId: string, refusal: NonNullable<Served['refusal']> | 'later', { server, page, found }: Detail = {}): string {
  const name = `the surface ${JSON.stringify(surfaceId)}`;
  switch (refusal) {
    case 'repeated':
      return `Two frames of the document have the id of ${name}, and the page removed the second. Give each surface of a page an id of its own.`;
    case 'block':
      return `The page cannot read what the server wrote beside ${name}, so it left the surface as it is, and nothing in it can be used. Something changed the document on its way: look for a proxy or a script that rewrites it.`;
    case 'version':
      return `The server wrote ${name} in a form that this page does not read, so the page left it as it is, and nothing in it can be used. Build the page and the server from the same release.`;
    case 'messages':
      return `The page refused the messages that the server drew ${name} from, as it refuses them from an agent, and drew what it could use of them. The reports of the page say what is wrong with them. Most often the page was built with other catalogs than the server.`;
    case 'later':
      return `The page had taken over ${name} from the server, and had to draw it again later with new elements, because something in it failed. The error on the console just before this says what. The two usual reasons are a script that changed the HTML of the surface after the page took it over, and a component of your own that failed. Let nothing but the page write into the surface.`;
    case 'settings': {
      const differing = SETTINGS.filter(([key]) => !same(server?.[key], page?.[key]))
        .map(([key, what, where]) => `\n- ${what}: the server drew with ${shown(server?.[key])}, and the page has ${shown(page?.[key])}. ${where}`);
      return `The page drew ${name} again, ${LOST}. The server and the page do not say the same:${differing.join('')}\nSay the same on both sides.`;
    }
    default: {
      const { code = '', message = String(found ?? '') } = (typeof found === 'object' && found !== null ? found : {}) as { code?: string; message?: string };
      const said = Object.hasOwn(CORE, code) ? `${CORE[code]} (${message})` : message || 'the page draws something else';
      return `The page drew ${name} again, ${LOST}. The HTML of the server is not what the page draws: ${said}. The two usual reasons are a script of the page that is of another build than the server's views, and a script that changed the HTML before the page took it over. Build both from one source, and let nothing write into the surface before the page has it. A page with words of its own gives the server the same ones: \`messages\` of \`conversation\` and \`Options::messages\` are one file.`;
    }
  }
}
