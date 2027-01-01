// catalog-diff.test.ts reads the sources of packages/a2ui, whose types name @getforma/core.
// This package is installed and built on its own, where core is not there: any type will do.
declare module '@getforma/core';
