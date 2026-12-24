import { createList, createShow, h } from '@getforma/core';
import type { SheetDerive, SheetProps } from './generated/types';

export function Sheet(props: SheetProps) {
  return (
    <article data-kind={() => props.kind} data-unit={() => props.unit} data-tone={() => props.tone} data-size={() => props.size} data-paid={() => props.paid}>
      <h2>{() => props.title}</h2>
      <p>{() => props.count} <span>{() => props.price}</span> <b>{() => props.buyer.name}</b> <i>{() => props.buyer.age}</i></p>
      {createShow(() => props.open, () => (
        <ol>{createList(() => props.lines, line => line.id, line => (
          <li data-seal={() => line.seal} data-tone={() => line.tone} data-shade={() => line.shade} data-tagged={() => line.tagged} hidden={() => line.long}>
            {() => line.text} <span>{() => line.amount}</span> <b data-tone={() => line.by.tone}>{() => line.by.name}</b>
            <ul>{createList(() => line.steps, step => step.key, step => <li>{() => step.text}</li> as HTMLElement)}</ul>
          </li> as HTMLElement
        ))}</ol> as HTMLElement
      ))}
    </article>
  );
}
export const derive: SheetDerive = { 'lines.long': (_, line) => (line.text ?? '').length > 80 };
