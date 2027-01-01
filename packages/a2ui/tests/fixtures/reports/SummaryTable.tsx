import { createList, h } from '@getforma/core';
import type { SummaryTableHandlers, SummaryTableProps } from './generated/types';

export function SummaryTable(props: SummaryTableProps) {
  return (
    <table class="summary-table">
      <caption>{() => props.title} <time>{() => props.asOf}</time></caption>
      <thead><tr><th scope="col">Name</th><th scope="col">Total</th><th scope="col">Change</th></tr></thead>
      <tbody>{createList(() => props.rows, row => row.id, row => (
        <tr data-tone={() => row.tone}>
          <th scope="row"><button type="button" data-key={() => row.id} aria-current={() => row.current}>{() => row.label}</button></th>
          <td>{() => row.total}</td>
          <td data-direction={() => row.change.direction}>{() => row.change.percent}</td>
        </tr> as HTMLElement
      ))}</tbody>
    </table>
  );
}
export const on: SummaryTableHandlers = {
  click({ key, set, raise }) { if (key !== undefined) { set('selected', key); raise('select'); } },
};
