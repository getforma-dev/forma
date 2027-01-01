// A surface with one component of the catalog, drawn as a page draws it.
import { MessageProcessor, mountSurface, PERMISSIVE_VALIDATION, type A2uiReport, type Catalog, type ComponentImplementation, type ProcessorOptions, type UserAction } from '@getforma/a2ui';
import { dataCatalog, DATA_CATALOG_ID } from '../src/index.js';

export type Body = Record<string, unknown>;
export const at = (path: string): Body => ({ '@path': path });

/** A table of depots, as `Dataset::from_records` of `forma-a2ui` places one: a share, two numbers with units, words and a day. */
export const DEPOTS = {
  asOf: '2026-12-14T06:00:00Z', source: 'dispatch log',
  columns: [
    { key: 'depot', label: 'Depot' },
    { key: 'parcelsShare', label: 'Share', kind: 'number', unit: 'percent' },
    { key: 'parcels', label: 'Parcels', kind: 'number', sorted: 'descending' },
    { key: 'revenue', label: 'Revenue', kind: 'number', unit: 'EUR' },
    { key: 'load', label: 'Load', kind: 'number', unit: 'kg' },
    { key: 'note', label: 'Note' },
    { key: 'opened', label: 'Opened', kind: 'date' },
  ],
  rows: [
    { key: 'Northgate', name: 'Northgate', cells: [{ value: 45.2 }, { value: 12840 }, { value: 51360.5 }, { value: 1840 }, { text: 'New ramp' }, { text: '2021-11-15' }] },
    { key: 'Harbour', name: 'Harbour', cells: [{ value: 34.8 }, { value: 9870 }, { value: -120 }, {}, {}, { text: '2019-03-01' }] },
    { key: 'Hillcrest', name: 'Hillcrest', cells: [{ value: 20 }, { value: 5690 }, { value: 0, text: 'nothing yet' }, { value: 0 }, { text: '' }, {}] },
  ],
};

export function draw(component: Body, data: Body = {}, { catalog = dataCatalog, ...options }: Partial<ProcessorOptions<ComponentImplementation>> & { catalog?: Catalog<ComponentImplementation> } = {}) {
  const processor = new MessageProcessor<ComponentImplementation>({ catalogs: [catalog], validation: PERMISSIVE_VALIDATION, locale: 'en-US', timeZone: 'UTC', ...options });
  const reports: A2uiReport[] = [];
  const actions: UserAction[] = [];
  processor.onReport(report => reports.push(report));
  processor.onAction(action => actions.push(action));
  processor.processMessages({ version: '1.0', createSurface: { surfaceId: 's', catalogId: DATA_CATALOG_ID, dataModel: data, components: [{ id: 'root', ...component }] } });
  const surface = processor.surface('s');
  if (surface === undefined) throw new Error(JSON.stringify(reports));
  const { element } = mountSurface(surface, document.body);
  const all = (selector: string): HTMLElement[] => [...element.querySelectorAll<HTMLElement>(selector)];
  const find = (selector: string): HTMLElement => {
    const [found] = all(selector);
    if (found === undefined) throw new Error(`nothing matches ${selector} in ${element.innerHTML}`);
    return found;
  };
  /** The text of each cell of the body, row by row, as its three parts: the data's words, its number, and what the page wrote. */
  const cells = (): string[][] => all('tbody tr').map(row => [...row.children].map(cell => [...cell.children].map(part => part.textContent).join('|')));
  return { processor, surface, element, find, all, cells, reports, actions };
}
