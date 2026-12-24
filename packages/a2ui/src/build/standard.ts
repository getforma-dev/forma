/**
 * What any catalog is read with: the two documents of the standard that a catalog's own refers to, and how they are read.
 *
 * `scripts/agent-ui-codegen/a2ui.mjs` adds the standard's other documents to this for the package's own tables, so an
 * application's table starts with the same rows as `A2UI_SCHEMA`.
 */
import agentToRenderer from '../../../../spec/vendor/a2ui/upstream/specification/v1_0/json/agent_to_renderer.json' with { type: 'json' };
import commonTypes from '../../../../spec/vendor/a2ui/upstream/specification/v1_0/json/common_types.json' with { type: 'json' };
import basicCatalog from '../../../../spec/vendor/a2ui/upstream/catalogs/basic/v1/catalog.json' with { type: 'json' };
import type { Marks } from './checks.ts';
import type { RawSchema, SchemaDocument } from './model.ts';

const COMMON = 'common_types.json#/$defs';
const DOWN = 'agent_to_renderer.json#/$defs';

/** The compiler gives an imported document a type of its own, with a union wherever two members differ. */
const schemaOf = (document: object): RawSchema => document as RawSchema;

export const DOCUMENTS: readonly SchemaDocument[] = [
  { file: 'common_types.json', schema: schemaOf(commonTypes) },
  { file: 'agent_to_renderer.json', root: 'AgentToRendererMessage', schema: schemaOf(agentToRenderer) },
];
export const COMMON_TYPES: Readonly<Record<string, RawSchema>> = schemaOf(commonTypes).$defs ?? {};

/** An application's component may stand in one of these, or hold it. */
export const BASIC_COMPONENTS: readonly string[] = Object.keys(basicCatalog.components);

/** Every catalog is read under this name. Its components stay open, because the envelope adds properties of its own and closes the result. */
export const CATALOG_FILE = 'catalog.json';
export const COMPONENTS_SECTION = { suffix: 'Component', base: 'ComponentCommon' };
/** A catalog that types a setting as an id means another component, and the engine has to follow it. */
export const STANDS: Readonly<Record<string, string>> = { ComponentId: 'Child' };

/** Keywords that only describe. */
export const ANNOTATIONS: readonly string[] = [
  // A 2020-12 validator does not check a format unless it is asked to. `FORMATS` names the one that is checked.
  'format',
  'discriminator', 'returnType', 'requiresUserActivation', 'allowedParents', 'allowedChildren', 'metadata', 'x-a2ui-url-context',
  // What a catalog says about itself.
  'protocolVersion', 'catalogId', 'instructions',
];

/**
 * The format that is checked, as a pattern. Upstream's own cases expect an `openUrl` whose address is no URI to be
 * refused. A scheme, and nothing that upstream refuses after it: an address with a letter such as "ä" is a link. Which
 * ones may open is the address policy's to say.
 */
export const FORMATS: Readonly<Record<string, string>> = { uri: '^[A-Za-z][A-Za-z0-9+.\\-]*:\\S*$' };

/** Inline schemas that become a definition, so that there is a name for them. */
export const NAMES: Readonly<Record<string, string>> = {
  ...Object.fromEntries(['CreateSurface', 'UpdateComponents', 'UpdateDataModel', 'DeleteSurface', 'CallRendererFunction', 'AgentFunctionResponse']
    .map(name => [`${DOWN}/${name}Message/properties/version`, 'ProtocolVersion'])),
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
};

/** The part each common type plays in a component's settings. */
export const MARKS: Marks = {
  roles: { Child: 'child', ChildList: 'children', Action: 'action', Checks: 'checks' },
  bound: 'DataBinding',
  role: 'value',
};

/** What the first rows of every table hold: `A2UI_SCHEMA`. */
export const ROOTS: readonly string[] = [
  'AgentToRendererMessage', 'DynamicValue', 'DynamicString', 'DynamicNumber', 'DynamicBoolean', 'DynamicStringList', 'Child', 'ChildList', 'Action', 'Checks', 'ComponentCommon', 'Surface',
];
