/**
 * How the A2UI 1.0 schemas are read, and what is written from them (FORMA-475).
 *
 * Verified by: scripts/agent-ui-codegen-a2ui.test.mjs
 */

const JSON_FOLDER = 'upstream/specification/v1_0/json';
const COMMON = 'common_types.json#/$defs';
const DOWN = 'agent_to_renderer.json#/$defs';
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
      file: 'catalog.json',
      path: 'upstream/catalogs/basic/v1/catalog.json',
      rename: { anyComponent: 'BasicComponent', anyFunction: 'BasicFunctionCall' },
      // A catalog leaves its schemas open, because the envelope adds properties of its own and closes the result.
      sections: { components: { suffix: 'Component', base: 'ComponentCommon' }, functions: { suffix: 'Call', base: 'FunctionCommon' } },
    },
  ].map(entry => ({ path: `${JSON_FOLDER}/${entry.file}`, ...entry })),
  enumerations: {
    ErrorCode: { path: 'upstream/specification/v1_0/docs/a2ui_protocol.md', doc: 'The standard error codes of the wire', values: errorCodes },
  },
  model: {
    composed: true,
    annotations: [
      // A 2020-12 validator does not check a format unless it is asked to. `formats` below names the one that is checked.
      'format',
      'discriminator', 'returnType', 'requiresUserActivation', 'allowedParents', 'x-a2ui-url-context',
      // What a catalog says about itself.
      'protocolVersion', 'catalogId', 'instructions',
    ],
    // Upstream's own cases expect an `openUrl` whose address is no URI to be refused. A scheme, and nothing that upstream
    // refuses after it: an address with a letter such as "ä" is a link. Which ones may open is the address policy's to say.
    formats: { uri: '^[A-Za-z][A-Za-z0-9+.\\-]*:\\S*$' },
    names: {
      ...Object.fromEntries([
        ...['CreateSurface', 'UpdateComponents', 'UpdateDataModel', 'DeleteSurface', 'CallRendererFunction', 'AgentFunctionResponse'].map(name => `${DOWN}/${name}Message`),
        UP, 'renderer_data_model.json#',
      ].map(holder => [`${holder}/properties/version`, 'ProtocolVersion'])),
      [`${COMMON}/ComponentCommon/properties/@metadata`]: 'Metadata',
      [`${COMMON}/ChildList/oneOf/1`]: 'ChildTemplate',
      [`${COMMON}/IndexSystemFunction/properties/args`]: 'IndexArguments',
      [`${COMMON}/FunctionCall/allOf/1/oneOf/1`]: 'CatalogFunctionCall',
      [`${COMMON}/Checkable/properties/@checks`]: 'Checks',
      [`${COMMON}/Action/oneOf/0`]: 'EventAction',
      [`${COMMON}/Action/oneOf/0/properties/event`]: 'ActionEvent',
      [`${COMMON}/Action/oneOf/1`]: 'FunctionAction',
      [`${COMMON}/FunctionResponse/properties/error`]: 'FunctionError',
      [`${COMMON}/FunctionResponse/oneOf/0`]: 'FunctionResult',
      [`${COMMON}/FunctionResponse/oneOf/1`]: 'FunctionFailure',
      [`${DOWN}/CreateSurfaceMessage/properties/createSurface`]: 'CreateSurface',
      [`${DOWN}/CreateSurfaceMessage/properties/createSurface/properties/metadata`]: 'Metadata',
      [`${DOWN}/UpdateComponentsMessage/properties/updateComponents`]: 'UpdateComponents',
      [`${DOWN}/UpdateDataModelMessage/properties/updateDataModel`]: 'UpdateDataModel',
      [`${DOWN}/DeleteSurfaceMessage/properties/deleteSurface`]: 'DeleteSurface',
      [`${DOWN}/CallRendererFunctionMessage/properties/callRendererFunction`]: 'CallRendererFunction',
      [`${DOWN}/CallRendererFunctionMessage/properties/callRendererFunction/properties/callFunction`]: 'RendererFunctionCall',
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
  marks: {
    roles: { Child: 'child', ChildList: 'children', Action: 'action', Checks: 'checks' },
    bound: 'DataBinding',
    role: 'value',
  },
  typescript: 'packages/a2ui/src/generated',
  types: [
    { file: 'types.ts', holds: definition => definition.file !== 'catalog.json' },
    { file: 'basic-types.ts', holds: definition => definition.file === 'catalog.json', imports: './types.js', flat: true },
  ],
  tables: [
    {
      file: 'schema.ts', constant: 'A2UI_SCHEMA', holds: 'The messages to the renderer, and the common types a catalog is made of,',
      roots: ['AgentToRendererMessage', 'DynamicValue', 'DynamicString', 'DynamicNumber', 'DynamicBoolean', 'DynamicStringList', 'Child', 'ChildList', 'Action', 'Checks', 'ComponentCommon', 'Surface'],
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
      file: 'basic-schema.ts', constant: 'A2UI_BASIC_SCHEMA', extends: 'schema.ts', holds: 'The components and the functions of the Basic Catalog',
      roots: ['BasicComponent', 'BasicFunctionCall'], functions: 'BASIC_FUNCTIONS',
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
