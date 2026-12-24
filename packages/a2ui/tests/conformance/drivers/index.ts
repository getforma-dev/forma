// What runs a case, by the case's action. A ticket that builds a feature adds its driver here, in a file of its own.
import type { Rules } from '../../../../../scripts/agent-ui-profile.mjs';
import type { Case } from '../suites.js';
import { dispatchAction, selectCatalog } from './actions.js';
import { fromJson } from './catalog.js';
import { dataModel, resolvePathCase } from './data.js';
import { measureGrowth, processMessages, schemaCase, validate } from './messages.js';
import { validateCommonType } from './types.js';

export type Driver = (testCase: Case, rules?: Rules) => void | Promise<void>;

/**
 * Still without a driver: `evaluate_function` (FORMA-478), `get_renderer_capabilities` and
 * `get_renderer_data_model` (FORMA-479), `parse_expression_template` (FORMA-556). Their cases fail, and are pending.
 */
export const DRIVERS: Readonly<Record<string, Driver>> = {
  data_model: dataModel,
  dispatch_action: dispatchAction,
  from_json: fromJson,
  measure_growth: measureGrowth,
  process_messages: processMessages,
  resolve_path: resolvePathCase,
  schema: schemaCase,
  select_catalog: selectCatalog,
  validate,
  validate_common_type: validateCommonType,
};
