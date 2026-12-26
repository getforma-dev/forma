import { createList, h } from '@getforma/core';
import type { JobTableHandlers, JobTableProps } from './generated/types';

export function JobTable(props: JobTableProps) {
  return (
    <table class="desk-jobs">
      <thead><tr><th scope="col">Job</th><th scope="col">Owner</th><th scope="col">Status</th><th scope="col">Due</th><th scope="col">Euros</th></tr></thead>
      <tbody>{createList(() => props.jobs, job => job.id, job => (
        <tr data-status={() => job.status}>
          <th scope="row"><button type="button" data-key={() => job.id} aria-current={() => job.current}><span>{() => job.id}</span> <span>{() => job.bike}</span></button></th>
          <td>{() => job.owner}</td>
          <td>{() => job.state}</td>
          <td><time>{() => job.due}</time></td>
          <td>{() => job.price}</td>
        </tr> as HTMLElement
      ))}</tbody>
    </table>
  );
}
export const on: JobTableHandlers = {
  click({ key, set, raise }) { if (key !== undefined) { set('selected', key); raise('open'); } },
};
