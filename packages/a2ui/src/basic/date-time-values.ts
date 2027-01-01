// The two ways between an ISO 8601 text and what a browser's own date and time controls hold.
//
// A date with a time and a zone names a moment. A control that shows a time shows that moment on the person's clock, and
// it is written back with the zone of that clock. Everything else is what a calendar or a clock on the wall says: it is
// shown as it is written, and what the control does not show of it stays as it was.

import { contextOf } from '../renderer/compiled.js';
import { misfit } from '../renderer/values.js';

export type ControlType = 'date' | 'time' | 'datetime-local';

/** The parts of a text, each as written, or "" where it has none. `at` is the moment, for one that names a moment. */
interface Parts { readonly date: string; readonly time: string; readonly zone: string; readonly at?: number }

const WRITTEN = /^(\d{4}-\d\d-\d\d)?(?:(?:^|[T ])(\d\d:\d\d(?::\d\d(?:\.\d{1,3})?)?)(Z|[+-]\d\d:\d\d)?)?$/;

function read(text: string): Parts | undefined {
  // A control knows no more than thousandths of a second.
  const [found, date = '', time = '', zone = ''] = WRITTEN.exec(text.trim().toUpperCase().replace(/(\.\d{3})\d+/, '$1')) ?? [];
  const start = `${date || '2000-01-01'}T${time || '00:00'}`;
  const wall = new Date(`${start}Z`);
  // 30 February is no date, though a browser may read it as one in March.
  if (!found || Number.isNaN(+wall) || !wall.toISOString().startsWith(start.slice(0, 16))) return undefined;
  const at = Date.parse(start + zone);
  return Number.isNaN(at) ? undefined : { date, time, zone, ...(date && zone && { at }) };
}

/** What the person's clock says at a moment: "2026-01-31T10:30:00.000". */
function clock(at: number): string {
  const [here, wall] = [new Date(at), new Date(0)];
  wall.setUTCFullYear(here.getFullYear(), here.getMonth(), here.getDate());
  wall.setUTCHours(here.getHours(), here.getMinutes(), here.getSeconds(), here.getMilliseconds());
  return wall.toISOString().slice(0, -1);
}

/** How far that clock is ahead of UTC, in milliseconds. Not `getTimezoneOffset`, which leaves out the seconds that zones had before 1900. */
const ahead = (at: number): number => Date.parse(`${clock(at)}Z`) - at;

/** The parts as a control shows them. None for a moment that the person's clock puts outside the years 1 to 9999: a control has no such date. */
function local(text: string, type: ControlType): Parts | undefined {
  const parts = read(text);
  if (parts?.at === undefined || type === 'date') return parts;
  const [date = '', time = ''] = clock(parts.at).split('T');
  return /^(?!0000)\d{4}-/.test(date) ? { ...parts, date, time: time.slice(0, parts.time.length) } : undefined;
}

/** What a control of this type is given for a text, or "" for one that is no such date. `missing` is the time of a date without one. */
export function toControl(text: string, type: ControlType, missing = '00:00'): string {
  const { date = '', time = '' } = local(text, type) ?? {};
  if (type === 'datetime-local') return date && `${date}T${time || missing}`;
  return type === 'date' ? date : time;
}

declare const process: { readonly env: { readonly NODE_ENV?: string } };

/** The same for a limit. One that is no date is none, and the developer hears of it, as of any setting that does not fit. */
export function limitOf(props: { readonly min?: string; readonly max?: string }, name: 'min' | 'max', type: ControlType, missing?: string): string {
  const text = props[name] ?? '';
  if (process.env.NODE_ENV !== 'production' && text !== '' && read(text) === undefined) misfit({ context: contextOf(props) }, name, () => 'a date, a time or both, by ISO 8601');
  return toControl(text, type, missing);
}

/** What is written for what a control holds. `before` is what was there, and `limits` say for an empty field whether a zone is wanted. */
export function fromControl(entered: string, type: ControlType, before: string, limits: readonly string[] = []): string {
  const [now, old] = [local(entered, type), local(before, type)];
  if (now === undefined || (type !== 'time' && !now.date) || (type !== 'date' && !now.time)) return '';
  const date = type === 'time' ? old?.date ?? '' : now.date;
  let time = type === 'date' ? old?.time ?? '' : now.time;
  // Only a whole date takes over a zone. A time alone would then be read on another clock than the one it was picked on.
  const zone = old?.zone ?? (type === 'datetime-local' ? [before, ...limits].map(text => read(text)?.zone).find(Boolean) : '');
  // A browser leaves out seconds that are zero. The standard wants them, so only a value without a zone that had none stays without.
  if (time.length === 5 && (zone || old?.time.length !== 5)) time += ':00';
  const text = date && time ? `${date}T${time}` : date + time;
  if (!time || !zone) return text;
  if (!date || type === 'date') return text + zone;

  // An hour that is skipped when the clocks change becomes the one after it. Of an hour that comes twice, the one that
  // is as far from UTC as the value was, or else the first.
  let at = Date.parse(text);
  if (old?.at !== undefined) {
    const wall = Date.parse(`${text}Z`);
    const same = wall - ahead(old.at);
    if (same + ahead(same) === wall) at = same;
  }
  const offset = ahead(at);
  // A zone is written in whole minutes. Before 1900 many had seconds too, and the moment is then written in UTC.
  if (offset % 60_000 !== 0 || offset === 0) return `${new Date(at).toISOString().slice(0, text.length)}Z`;
  return clock(at).slice(0, text.length) + (offset < 0 ? '-' : '+') + new Date(Math.abs(offset)).toISOString().slice(11, 16);
}

/** Whether a control holds a value outside its limits. For a time, a range may go over midnight. A limit without seconds holds for all of its minute. */
export function isOutside(shown: string, earliest: string, latest: string, type: ControlType): boolean {
  if (shown === '') return false;
  const early = shown < earliest && !earliest.startsWith(shown);
  const late = latest !== '' && shown > latest && !shown.startsWith(latest);
  return type === 'time' && latest !== '' && earliest > latest ? early && late : early || late;
}

/**
 * What the browser says of a value outside its limits, in the person's language. A control of its own is asked, because
 * the one on the page may hold half a date, or still the limits from before.
 */
export function rangeSentence(shown: string, earliest: string, latest: string, type: ControlType): string {
  const control = document.createElement('input');
  Object.assign(control, { type, min: earliest, max: latest, value: shown });
  return control.validationMessage;
}
