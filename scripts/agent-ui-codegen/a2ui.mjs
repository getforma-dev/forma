/**
 * How the A2UI 1.0 schemas are read, and what is written from them (FORMA-475).
 *
 * What an application's catalog is read with too stands in `packages/a2ui/src/build/standard.ts`.
 *
 * Verified by: scripts/agent-ui-codegen-a2ui.test.mjs
 */
import { ANNOTATIONS, CATALOG_FILE, COMPONENTS_SECTION, FORMATS, MARKS, NAMES, ROOTS, STANDS } from '../../packages/a2ui/src/build/standard.ts';

const JSON_FOLDER = 'upstream/specification/v1_0/json';
const UP = 'renderer_to_agent.json#';
const CATALOG = 'catalog_definition.json#';
const BASIC = 'catalog.json#/components';

/** Two constraints that are left out, as `unread` below records them. */
const NAMES_A_COMPONENT = { properties: { properties: { type: 'object', properties: { component: { type: 'object', required: ['const'] } }, required: ['component'] } }, required: ['properties'] };
const A_DATE_OR_A_TIME = { if: { type: 'string' }, then: { oneOf: [{ format: 'date' }, { format: 'time' }, { format: 'date-time' }] } };

/** The wire error codes. No schema lists them, only the protocol document does. */
export function errorCodes(document) {
  const [, list] = document.split('Standard wire error codes are:\n');
  const codes = [];
  for (const line of (list ?? '').split('\n')) {
    if (!line.startsWith('  - `"')) break;
    codes.push(...[...line.slice(0, line.indexOf(':')).matchAll(/`"([A-Z_]+)"`/g)].map(match => match[1]));
  }
  if (codes.length === 0 || new Set(codes).size !== codes.length) throw new Error('the protocol document has no list of the standard wire error codes');
  return codes;
}

/** Written by `basic.mjs` into the generated folder, from the declaration in `packages/a2ui/src/basic/catalog.ts`. */
export const BASIC_FILES = ['basic-props.ts', 'basic-page.ts', 'basic-server.json', 'basic-instructions.md'];

export const A2UI = {
  vendor: 'spec/vendor/a2ui',
  from: 'upstream/{specification/v1_0,catalogs/basic/v1}',
  documents: [
    { file: 'common_types.json' },
    { file: 'agent_to_renderer.json', root: 'AgentToRendererMessage' },
    { file: 'agent_to_renderer_list.json', root: 'AgentToRendererMessageList' },
    { file: 'agent_to_renderer_list_wrapper.json', root: 'AgentToRendererMessageListWrapper' },
    { file: 'renderer_to_agent.json', root: 'RendererToAgentMessage' },
    { file: 'renderer_to_agent_list.json', root: 'RendererToAgentMessageList' },
    { file: 'renderer_to_agent_list_wrapper.json', root: 'RendererToAgentMessageListWrapper' },
    { file: 'renderer_data_model.json', root: 'RendererDataModel' },
    { file: 'renderer_capabilities.json', root: 'RendererCapabilities' },
    { file: 'agent_capabilities.json', root: 'AgentCapabilities' },
    { file: 'catalog_definition.json', root: 'CatalogDefinition' },
    {
      file: CATALOG_FILE,
      path: 'upstream/catalogs/basic/v1/catalog.json',
      rename: { anyComponent: 'BasicComponent', anyFunction: 'BasicFunctionCall' },
      sections: { components: COMPONENTS_SECTION, functions: { suffix: 'Call', base: 'FunctionCommon' } },
      stands: STANDS,
    },
  ].map(entry => ({ path: `${JSON_FOLDER}/${entry.file}`, ...entry })),
  enumerations: {
    ErrorCode: { path: 'upstream/specification/v1_0/docs/a2ui_protocol.md', doc: 'The standard error codes of the wire', values: errorCodes },
  },
  model: {
    composed: true,
    annotations: ANNOTATIONS,
    formats: FORMATS,
    names: {
      ...NAMES,
      [`${UP}/properties/version`]: 'ProtocolVersion',
      'renderer_data_model.json#/properties/version': 'ProtocolVersion',
      [`${UP}/oneOf/0`]: 'ActionMessage',
      [`${UP}/oneOf/1`]: 'CallAgentFunctionMessage',
      [`${UP}/oneOf/2`]: 'RendererFunctionResponseMessage',
      [`${UP}/oneOf/3`]: 'ErrorMessage',
      [`${UP}/properties/action`]: 'UserAction',
      [`${UP}/properties/action/properties/metadata`]: 'Metadata',
      [`${UP}/properties/callAgentFunction`]: 'CallAgentFunction',
      [`${UP}/properties/error`]: 'RendererError',
      [`${UP}/properties/error/oneOf/0`]: 'ValidationFailedError',
      [`${UP}/properties/error/oneOf/1`]: 'GenericError',
      [`${UP}/properties/error/oneOf/1/oneOf/0`]: 'SurfaceError',
      [`${UP}/properties/error/oneOf/1/oneOf/1`]: 'CallError',
      [`${CATALOG}/properties/metadata`]: 'Metadata',
      [`${CATALOG}/$defs/ComponentDefinition/allOf/1/properties/metadata`]: 'Metadata',
      [`${BASIC}/Tabs/properties/tabs/items`]: 'TabItem',
      [`${BASIC}/ChoicePicker/allOf/1/properties/options/items`]: 'ChoicePickerOption',
    },
    unread: {
      [`${CATALOG}/$defs/FunctionCallValidationSchema/properties/required/contains`]: {
        was: { const: '@call' },
        reason: 'a catalog loader checks it: "@call" is among the required names',
      },
      [`${CATALOG}/$defs/FunctionDefinition/allOf/2`]: {
        was: {
          if: { properties: { requiresUserActivation: { const: true } }, required: ['requiresUserActivation'] },
          then: { properties: { allowedCallers: { enum: ['rendererOnly'] } } },
        },
        reason: 'a catalog loader checks it: a function that needs a user gesture is for the renderer only',
      },
      [`${CATALOG}/$defs/LeafDefinition/allOf/1`]: {
        was: { not: { anyOf: [NAMES_A_COMPONENT, { properties: { allOf: { type: 'array', contains: NAMES_A_COMPONENT } }, required: ['allOf'] }] } },
        reason: 'a catalog loader checks it: a leaf definition is not a component',
      },
      [`${CATALOG}/$defs/ComponentDefinition/allOf/1/not`]: {
        was: { anyOf: [{ required: ['anyOf'] }, { required: ['oneOf'] }] },
        reason: 'a catalog loader checks it: a component is not a union',
      },
      [`${CATALOG}/$defs/ComponentDefinition/allOf/1/properties/allowedParents/uniqueItems`]: { was: true, reason: 'a name given twice changes nothing' },
      [`${CATALOG}/$defs/ComponentDefinition/allOf/1/properties/allowedChildren/uniqueItems`]: { was: true, reason: 'a name given twice changes nothing' },
      [`${BASIC}/DateTimeInput/allOf/1/properties/min/allOf/1`]: { was: A_DATE_OR_A_TIME, reason: 'the component reads the text: it is a date, a time or both' },
      [`${BASIC}/DateTimeInput/allOf/1/properties/max/allOf/1`]: { was: A_DATE_OR_A_TIME, reason: 'the component reads the text: it is a date, a time or both' },
    },
  },
  marks: MARKS,
  typescript: 'packages/a2ui/src/generated',
  types: [
    { file: 'types.ts', holds: definition => definition.file !== 'catalog.json' },
    { file: 'basic-types.ts', holds: definition => definition.file === 'catalog.json', imports: './types.js', flat: true },
  ],
  tables: [
    {
      file: 'schema.ts', constant: 'A2UI_SCHEMA', holds: 'The messages to the renderer, and the common types a catalog is made of,',
      roots: ROOTS, id: true,
    },
    {
      file: 'renderer-to-agent-schema.ts', constant: 'A2UI_RENDERER_TO_AGENT_SCHEMA', extends: 'schema.ts', holds: 'The messages to the agent',
      roots: ['RendererToAgentMessage', 'RendererDataModel'],
    },
    {
      file: 'capabilities-schema.ts', constant: 'A2UI_CAPABILITIES_SCHEMA', extends: 'schema.ts', holds: 'The capabilities of both sides, and the catalog document one of them can carry,',
      roots: ['RendererCapabilities', 'AgentCapabilities', 'CatalogDefinition'],
    },
    {
      file: 'basic-schema.ts', constant: 'A2UI_BASIC_MEMBERS', extends: 'schema.ts', holds: 'The components and the functions of the Basic Catalog, each by a row of its own,',
      roots: ['BasicComponent', 'BasicFunctionCall'], functions: 'BASIC_FUNCTIONS',
      // A page checks a component by the row of its type and a call by the row of its function, as it does for every catalog.
      apart: {
        roots: ['BasicComponent', 'BasicFunctionCall'], constant: 'A2UI_BASIC_SCHEMA', rows: 'BASIC_CHOICES',
        holds: 'The same with two more rows, which choose a component by its `component` and a call by its `@call`. No page names this table, so none carries those rows.',
      },
    },
  ],
  rust: 'crates/forma-a2ui',
  crate: 'forma_a2ui',
  patterns: 'pattern-a2ui.rs',
  roots: [
    'AgentToRendererMessage', 'AgentToRendererMessageListWrapper', 'RendererToAgentMessage', 'RendererToAgentMessageListWrapper',
    'RendererDataModel', 'RendererCapabilities', 'AgentCapabilities', 'CatalogDefinition', 'ValidationResult',
    'DynamicValue', 'DynamicString', 'DynamicNumber', 'DynamicBoolean', 'DynamicStringList', 'Child', 'ChildList', 'Action', 'Checkable',
    'ComponentCommon', 'FunctionCommon', 'Surface', 'ErrorCode',
  ],
};
