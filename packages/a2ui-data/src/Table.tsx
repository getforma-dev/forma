import { createList, createShow, h } from '@getforma/core';
import type { TableDerive, TableHandlers, TableProps } from './generated/types';
import { reach } from './reach';
import { createWriter, decimals, type Writer } from './said';
import { ENGLISH, filled, type Words } from './words';

/**
 * Every value is there three times at most: as the data has it in words, as it has it in a number, and as the page says
 * it. All that the data has is in the first HTML, and the stylesheet hides what is said better beside it.
 *
 * A space stands between two elements and never beside a text of the data: beside the marker of such a text Chrome
 * leaves it out of what it tells a screen reader, and a heading would be read as one word with its unit.
 */
export function Table(props: TableProps) {
  return (
    <div class="a2ui-table">
      <div class="a2ui-table-box" ref={reach}>
        <table>
          <caption id={props.domId}><span>{() => props.title}</span> <span class="a2ui-table-hint" lang={() => props.lang}>{() => props.hint}</span></caption>
          <thead>
            <tr>
              {createList(() => props.data.columns, column => column.key, column => (
                <th scope="col" aria-sort={() => column.sorted} data-kind={() => column.kind}>
                  {createShow(() => props.sort,
                    () => <button type="button" data-key={() => column.key}><span>{() => column.label}</span> <span class="a2ui-unit">{() => column.unit}</span></button> as HTMLElement,
                    () => <span><span>{() => column.label}</span> <span class="a2ui-unit">{() => column.unit}</span></span> as HTMLElement)}
                </th> as HTMLElement
              ))}
            </tr>
          </thead>
          <tbody>
            {createList(() => props.data.rows, row => row.key, row => (
              <tr>
                <th scope="row" class="a2ui-value"><span class="a2ui-plain">{() => row.name}</span><span class="a2ui-said">{() => row.said}</span></th>
                {/* As calls: of a row that is plain markup the compiler makes a template, which is HTML in a string, and this package holds none. */}
                {createList(() => row.cells, cell => cell.key, cell => h('td', { class: 'a2ui-value' },
                  h('span', { class: 'a2ui-plain' }, () => cell.text), h('span', { class: 'a2ui-number' }, () => cell.value), h('span', { class: 'a2ui-said' }, () => cell.said)) as HTMLElement)}
              </tr> as HTMLElement
            ))}
          </tbody>
        </table>
      </div>
      <p class="a2ui-table-count" data-total={() => props.data.total} lang={() => props.lang}>{() => props.count}</p>
      {createShow(() => props.more, () => <button type="button" class="a2ui-table-more" hidden={() => props.whole} lang={() => props.lang}>{() => props.offer}</button> as HTMLElement)}
      <p class="a2ui-about"><span class="a2ui-when"><span class="a2ui-plain">{() => props.data.asOf}</span><span class="a2ui-said">{() => props.read}</span></span> <span class="a2ui-source">{() => props.data.source}</span></p>
    </div>
  );
}

/** The most decimals that the numbers of a column are filled up to: one digit. One number with more has them alone. */
const PLACES = 6;

/** The values of a table that only a page works out, in these words. */
export function tableValues(words: Words = {}, writer: Writer = createWriter()): TableDerive {
  const say = { ...ENGLISH, ...words };
  return {
    'data.rows.said': (props, row, page) => (props.data.columns[0]?.kind === 'date' ? writer.day(row.name, page) : ''),
    'data.rows.cells.said'(props, cell, page) {
      // A cell has no name: it belongs to the column at its place, after the one that names the row.
      const column = props.data.columns[Number(cell.key) + 1];
      if (cell.text) return column?.kind === 'date' ? writer.day(cell.text, page) : '';
      return cell.value === undefined ? say.empty : writer.number(cell.value, column?.unit, page, Number(props.places[Number(cell.key)] ?? 0));
    },
    // For each column after the first: as many as the number with the most of them, so that digits stand under digits. One
    // digit for each, so a cell finds its own without a look at the others.
    places({ data: { columns, rows } }) {
      const most = columns.slice(1).map(() => 0);
      for (const { cells } of rows) for (const { key, text, value } of cells) {
        const before = most[Number(key)];
        if (before !== undefined && !text && value !== undefined) most[Number(key)] = Math.max(before, Math.min(decimals(value), PLACES));
      }
      return most.join('');
    },
    count(props, _, page) {
      const { columns, rows, total = 0 } = props.data;
      // Without columns there is no table yet, or it was more than a surface holds: neither is a table of no rows.
      if (columns.length === 0) return '';
      if (rows.length === 0 && total <= 0) return say.none;
      return total > rows.length ? filled(say.count, { shown: writer.number(rows.length, undefined, page), total: writer.number(total, undefined, page) }) : '';
    },
    offer: () => say.more,
    whole: props => !((props.data.total ?? 0) > props.data.rows.length),
    hint: props => (props.sort ? say.sortable : ''),
    read: (props, _, page) => writer.moment(props.data.asOf, page),
    // English words are English on any page. An application's are in the language of its page, unless it says another.
    lang: (_, __, page) => (Object.keys(words).length === 0 ? 'en' : words.lang ?? page.locale),
  };
}
export const derive: TableDerive = /* @__PURE__ */ tableValues();

export const on: TableHandlers = {
  click({ event, key, props, set, raise }) {
    const pressed = (event.target as Element).closest('button');
    if (pressed?.classList.contains('a2ui-table-more')) return raise('more', 'once');
    const column = pressed && props.data.columns.find(each => each.key === key);
    if (!column) return;
    // What is asked for goes into the data, and the rows stay as they stand until the application sends them in the new
    // order: the mark on a heading is how they stand, never what was pressed.
    set('sortBy', column.key);
    // The other way round by the column that they stand by, else the largest number first and the first word first.
    set('descending', column.sorted === 'none' ? column.kind === 'number' : column.sorted === 'ascending');
    raise('sort', 'once');
  },
};
