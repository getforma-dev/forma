// The FORMA_E_CATALOG_* codes (FORMA-504): what `forma catalog` finds wrong with
// an application's A2UI catalogs. docs/DIAGNOSTICS.md has the same words for
// each, and an example; tests/catalog.test.ts holds the two equal. They are
// here too because the bundled knowledge is that of a released Forma version.

import type { CatalogueEntry } from './render.js';

export const DECLARATION = 'FORMA_E_CATALOG_DECLARATION';
export const PUBLISHED = 'FORMA_E_CATALOG_PUBLISHED';
export const OUTDATED = 'FORMA_E_CATALOG_OUTDATED';
export const RELEASE_EDITED = 'FORMA_E_CATALOG_RELEASE_EDITED';
export const RELEASE_GONE = 'FORMA_E_CATALOG_RELEASE_GONE';

export const CATALOG_CATALOGUE: Readonly<Record<string, CatalogueEntry>> = Object.freeze({
  [DECLARATION]: {
    title: 'The declaration of a catalog is refused',
    why: 'catalog.ts cannot be bundled or run, or declares something that no page, server or model could use. No file was written. The message says what is wrong, at the line of the call that is.',
    fix: 'Correct the declaration at that place, then run forma catalog build.',
  },
  [PUBLISHED]: {
    title: 'A published catalog changed without a new id',
    why: 'published/ beside catalog.ts holds a document that was released under this id or this version, and the declaration now says something else. Pages in use were built with the released one and are cached, so under the same id they would refuse, or misread, what a newer server sends. A better sentence is a change too. No file was written.',
    fix: 'Give the changed catalog the id that the message names, and keep the file in published/. Or take the change back.',
  },
  [OUTDATED]: {
    title: 'The generated files of a catalog are out of date',
    why: 'The files in generated/ are not what catalog.ts and the installed @getforma/a2ui give now, so the page, the server and the model may each work from another catalog. The declaration or a view was edited, or the package was updated, and the files were not written again.',
    fix: 'Run forma catalog build, look at the difference, and commit the files.',
  },
  [RELEASE_EDITED]: {
    title: 'A released catalog document was edited',
    why: 'A file in published/ does not say what it said in the commit it was compared with. Pages in use still have the released document, and nothing else can tell that this copy of it changed. How the file is laid out does not count.',
    fix: 'Check out the file from that commit again, and release the change as a new version.',
  },
  [RELEASE_GONE]: {
    title: 'A released catalog document is gone',
    why: 'A file in published/ that the compared commit has is no longer there. The server stops serving that version, its address stops leading to a document, and nothing stops another catalog from taking the id.',
    fix: 'Check out the file from that commit again while a page may still name the version. When its time is over, commit the deletion: the next check compares with that commit.',
  },
});
