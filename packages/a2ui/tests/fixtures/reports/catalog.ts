import {
  action, boolean, bound, choice, date, dateTime, defineCatalog, defineComponent, inPage, integer, json, keyIn, listOf, named, number, object, optional, rows, string, when,
} from '@getforma/a2ui/define';

const Tone = named('Tone', choice('good', 'bad', 'plain'), 'What a figure means for the reader. It chooses a colour.');

const SummaryTable = defineComponent({
  description: 'A table of figures, one row for each thing compared. A person can select one row.',
  props: {
    title: [bound(string), 'The heading above the table.'],
    rows: [bound(rows('id', {
      id: [string, 'A short, stable name for the row.'],
      label: [string, 'What the row is about.'],
      total: [number, 'The figure.'],
      tone: [optional(choice('good', 'bad', 'plain'), 'plain'), 'What the figure means for the reader.'],
      change: [optional(object({
        percent: [number, 'The change since the period before, in percent.'],
        direction: [choice('up', 'down', 'flat'), 'Which way the figure went.'],
      })), 'Leave it out when the period before is not known.'],
    })), 'The rows, in the order to show them.'],
    asOf: [optional(bound(dateTime)), 'When the figures were read.'],
    selected: [optional(bound(string)), 'The id of the selected row. Bind it: pressing a row writes it.'],
    select: [optional(action('select_row', { row: 'selected' })), 'Raised when a person presses a row, after `selected` is written.'],
  },
  derive: { 'rows.current': keyIn('selected') },
  allowedParents: ['Surface', 'Column', 'Card'],
});

const PeriodPicker = defineComponent({
  description: 'Lets a person choose one or more periods to compare.',
  checks: true,
  props: {
    label: [optional(bound(string)), 'The question above the periods.'],
    mode: [optional(choice('one', 'several'), 'one'), 'Whether a person can choose more than one.'],
    periods: [rows('name', {
      name: [string, 'A short, stable name for the period.'],
      from: [date, 'Its first day.'],
      to: [optional(date), 'Its last day. Leave it out for a period that has not ended.'],
    }), 'The periods to choose from.'],
    chosen: [bound(listOf(string)), 'The names of the chosen periods. Bind it: choosing writes it.'],
    most: [optional(integer, 3), 'How many periods can be chosen at most.'],
    searchable: [optional(boolean, true), 'Shows a field that finds a period by its name.'],
    tone: Tone,
    apply: [action('compare', { periods: 'chosen', mode: 'mode', reason: [string, 'Why these periods, in a few words.'] }), 'Raised by the button under the periods.'],
  },
  state: { search: '' },
  derive: {
    kind: when('mode', { one: 'radio', several: 'checkbox' }),
    'periods.picked': keyIn('chosen'),
    'periods.mark': when('periods.picked', { true: 'on', false: 'off' }),
    'periods.hidden': inPage(false),
  },
});

const Trend = defineComponent({
  description: 'A line over time, drawn on a canvas.',
  props: {
    points: [bound(json), 'The points, as the charting library takes them.'],
    tone: Tone,
  },
  browserOnly: true,
  allowedParents: ['Card'],
});

export default defineCatalog({
  catalogId: 'https://example.com/catalogs/reports/v1/catalog.json',
  title: 'Reports',
  description: 'What the reports page can draw.',
  instructions: 'Put at most one SummaryTable on a screen.',
  components: { SummaryTable, PeriodPicker, Trend },
});
