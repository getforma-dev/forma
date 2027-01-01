// The default icons, one for each name of the Basic Catalog. Drawn for this package, so they come under its license.
// Each is drawn on a grid of 24 by 24 with a round pen of 2. A page loads this file when its first icon is drawn.

const RING = 'M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0z';
const DAYS = 'M4 6h16v14H4zM4 10h16M8 3v4M16 3v4';
const HANDSET = 'M6 3h3l2 5-2.5 1.5a11 11 0 0 0 6 6L16 13l5 2v3a3 3 0 0 1-3 3A15 15 0 0 1 3 6a3 3 0 0 1 3-3z';
const HEART = 'M12 20C6 15.5 3 12 3 8.5a4.5 4.5 0 0 1 9-1 4.5 4.5 0 0 1 9 1c0 3.5-3 7-9 11.5z';
const LOCK = 'M5 11h14v10H5zM12 15v2M8 11';
const BELL = 'M6 17v-6a6 6 0 0 1 12 0v6M4 17h16M10 21h4';
const EYE = 'M2 12c5-9 15-9 20 0-5 9-15 9-20 0zM15 12a3 3 0 1 1-6 0 3 3 0 0 1 6 0z';
const SPEAKER = 'M3 9h4l5-4v14l-5-4H3z';
const STAR = 'M12 3l2.8 5.7 6.2.9-4.5 4.4 1.1 6.2L12 17.3 6.4 20.2 7.5 14 3 9.6l6.2-.9z';
const SLASH = 'M4 4l16 16';
/** A dot that is wider than the pen. */
const dot = (x: number, y: number): string => `M${x - 0.5} ${y}a.5.5 0 1 0 1 0 .5.5 0 1 0-1 0`;

/** Those whose shape is filled. */
export const FILLED: readonly string[] = ['favorite', 'star', 'starHalf'];

export const icons: Readonly<Record<string, string>> = {
  accountCircle: `${RING}M15 10a3 3 0 1 1-6 0 3 3 0 0 1 6 0zM6 18.5a7 7 0 0 1 12 0`,
  add: 'M12 5v14M5 12h14',
  arrowBack: 'M19 12H5M11 6l-6 6 6 6',
  arrowForward: 'M5 12h14M13 6l6 6-6 6',
  attachFile: 'M20 11l-8.5 8.5a5 5 0 0 1-7-7L13 4a3.3 3.3 0 0 1 4.7 4.7l-8.2 8.2a1.7 1.7 0 0 1-2.4-2.4L14.5 7',
  calendarToday: DAYS,
  call: HANDSET,
  camera: 'M3 8h4l2-3h6l2 3h4v11H3zM15.5 13a3.5 3.5 0 1 1-7 0 3.5 3.5 0 0 1 7 0z',
  check: 'M5 12.5l4.5 4.5L19 7.5',
  close: 'M6 6l12 12M18 6L6 18',
  delete: 'M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13M10 11v5M14 11v5',
  download: 'M12 4v11M7 10l5 5 5-5M5 20h14',
  edit: 'M4 20l1-5L16 4l4 4L9 19zM13 7l4 4',
  event: `${DAYS}M14 14h2v2h-2z`,
  error: `${RING}M12 7v6${dot(12, 16.5)}`,
  fastForward: 'M4 6l8 6-8 6zM12 6l8 6-8 6z',
  favorite: HEART,
  favoriteOff: HEART,
  folder: 'M3 5h6l2 3h10v11H3z',
  help: `${RING}M9.5 9.5a2.5 2.5 0 1 1 3.7 2.2c-.8.5-1.2 1-1.2 1.8${dot(12, 16.8)}`,
  home: 'M3 11l9-8 9 8M6 9v11h12V9M10 20v-6h4v6',
  info: `${RING}M12 11.5v5.5${dot(12, 7.5)}`,
  locationOn: 'M12 21c-4-4.5-7-8-7-11a7 7 0 0 1 14 0c0 3-3 6.5-7 11zM14.5 10a2.5 2.5 0 1 1-5 0 2.5 2.5 0 0 1 5 0z',
  lock: `${LOCK}V7a4 4 0 0 1 8 0v4`,
  lockOpen: `${LOCK}V6a4 4 0 0 1 7.8-1.2`,
  mail: 'M3 5h18v14H3zM3 7l9 6 9-6',
  menu: 'M4 6h16M4 12h16M4 18h16',
  moreVert: dot(12, 5) + dot(12, 12) + dot(12, 19),
  moreHoriz: dot(5, 12) + dot(12, 12) + dot(19, 12),
  notificationsOff: BELL + SLASH,
  notifications: BELL,
  pause: 'M8 5v14M16 5v14',
  payment: 'M3 5h18v14H3zM3 10h18M7 15h3',
  person: 'M16 8a4 4 0 1 1-8 0 4 4 0 0 1 8 0zM4 21a8 8 0 0 1 16 0',
  phone: HANDSET,
  photo: `M4 4h16v16H4zM4 17l5-5 4 4 3-3 4 4${dot(15, 8.5)}`,
  play: 'M7 5l12 7-12 7z',
  print: 'M7 9V3h10v6M7 17H4V9h16v8h-3M7 14h10v7H7z',
  refresh: 'M20 12a8 8 0 1 1-2.3-5.7L20 8.5M20 4v4.5h-4.5',
  rewind: 'M20 6l-8 6 8 6zM12 6l-8 6 8 6z',
  search: 'M17 10.5a6.5 6.5 0 1 1-13 0 6.5 6.5 0 0 1 13 0zM15.3 15.3L20 20',
  send: 'M21 3L3 10l7 4 4 7zM21 3L10 14',
  settings: 'M19 12a7 7 0 1 1-14 0 7 7 0 0 1 14 0zM14.5 12a2.5 2.5 0 1 1-5 0 2.5 2.5 0 0 1 5 0zM12 2v3M12 19v3M2 12h3M19 12h3M4.9 4.9L7 7M17 17l2.1 2.1M19.1 4.9L17 7M7 17l-2.1 2.1',
  share: 'M9 12a3 3 0 1 1-6 0 3 3 0 0 1 6 0zM21 5a3 3 0 1 1-6 0 3 3 0 0 1 6 0zM21 19a3 3 0 1 1-6 0 3 3 0 0 1 6 0zM8.6 10.5l6.8-4M8.6 13.5l6.8 4',
  shoppingCart: `M2 4h3l3 11h10l3-8H6${dot(9, 19.5)}${dot(17, 19.5)}`,
  skipNext: 'M6 5l10 7-10 7zM19 5v14',
  skipPrevious: 'M18 5L8 12l10 7zM5 5v14',
  star: STAR,
  // The left half is a shape. The right half is lines, each on its own, so that nothing is between them to fill.
  starHalf: 'M12 3v14.3L6.4 20.2 7.5 14 3 9.6l6.2-.9zM12 3l2.8 5.7M14.8 8.7l6.2.9M21 9.6L16.5 14M16.5 14l1.1 6.2M17.6 20.2L12 17.3',
  starOff: STAR,
  stop: 'M6 6h12v12H6z',
  upload: 'M12 15V4M7 9l5-5 5 5M5 20h14',
  visibility: EYE,
  visibilityOff: EYE + SLASH,
  volumeDown: `${SPEAKER}M16 9a4.5 4.5 0 0 1 0 6`,
  volumeMute: SPEAKER,
  volumeOff: `${SPEAKER}M16.5 9.5l5 5M21.5 9.5l-5 5`,
  volumeUp: `${SPEAKER}M16 9a4.5 4.5 0 0 1 0 6M18.5 6a9 9 0 0 1 0 12`,
  warning: `M12 3L2 20h20zM12 9.5v4.5${dot(12, 17)}`,
};
