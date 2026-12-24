// What runs a case, by the case's action. A ticket that builds a feature adds its driver here, in a file of its own.
import type { Rules } from '../../../../../scripts/agent-ui-profile.mjs';
import type { Case } from '../suites.js';
import { dispatchAction, selectCatalog } from './actions.js';
import { rendererCapabilitiesCase, rendererDataModelCase } from './capabilities.js';
import { fromJson } from './catalog.js';
import { dataModel, resolvePathCase } from './data.js';
import { evaluateFunction, parseExpressionTemplate } from './functions.js';
import { measureGrowth, processMessages, schemaCase, validate } from './messages.js';
import { validateCommonType } from './types.js';

export type Driver = (testCase: Case, rules?: Rules) => void | Promise<void>;

export const DRIVERS: Readonly<Record<string, Driver>> = {
  data_model: dataModel,
  dispatch_action: dispatchAction,
  evaluate_function: evaluateFunction,
  from_json: fromJson,
  get_renderer_capabilities: rendererCapabilitiesCase,
  get_renderer_data_model: rendererDataModelCase,
  measure_growth: measureGrowth,
  parse_expression_template: parseExpressionTemplate,
  process_messages: processMessages,
  resolve_path: resolvePathCase,
  schema: schemaCase,
  select_catalog: selectCatalog,
  validate,
  validate_common_type: validateCommonType,
};
