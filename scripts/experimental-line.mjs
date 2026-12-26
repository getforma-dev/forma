// The experimental line: workspace members that are versioned on their own and are
// not part of the coordinated release (release-package-inventory.mjs). They stay
// private in npm and `publish = false` in Cargo until their first release.
// A script that would trip over an unknown workspace member imports these names.
export const EXPERIMENTAL_NPM_PACKAGES = Object.freeze(['ag-ui', 'a2ui', 'a2ui-data']);
export const EXPERIMENTAL_CRATES = Object.freeze(['forma-ag-ui', 'forma-a2ui']);

/** Keeps `cargo package --workspace` to the coordinated crates. Cargo only warns when a workspace has none of these. */
export const COORDINATED_CARGO_SELECTION = Object.freeze(['--workspace', ...EXPERIMENTAL_CRATES.flatMap(name => ['--exclude', name])]);
