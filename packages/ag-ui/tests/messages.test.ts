import { expect, it } from 'vitest';
import type { AssistantMessage, Message } from '../src/index.js';
import { withCall } from '../src/messages.js';

it('a call of the last message is found without a look at the thread before it', () => {
  let looks = 0;
  const holding = (id: string): AssistantMessage => ({ id: `m-${id}`, role: 'assistant', toolCalls: [{ id, type: 'function', function: { name: 'f', arguments: '' } }] });
  const thread: Message[] = Array.from({ length: 1_000 }, (_, index) => new Proxy<Message>(holding(`c${index}`), { get(target, key) { looks++; return Reflect.get(target, key) as unknown; } }));
  const seen: string[] = [];
  const change = (id: string) => withCall([...thread, holding('open')], id, call => { seen.push(call.id); return call; })?.id;
  expect(change('open')).toBe('m-open');
  expect(looks).toBe(0);
  // One that is further back is found all the same, and one that nobody holds is not.
  expect([change('c0'), change('none')]).toEqual(['m-c0', undefined]);
  expect(looks).toBeGreaterThan(1_000);
  expect(seen).toEqual(['open', 'c0']);
});
