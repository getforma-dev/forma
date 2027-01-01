// The tests in the README, run as they stand there beside the chat of the README. They need nothing of ours but what an application has.
import { vi } from 'vitest';

// The dialogs and the API of the application, which none of these tests asks.
Object.assign(globalThis, { api: {}, askThePerson: vi.fn(), decide: vi.fn() });
await import('readme:chat.test.ts');
await import('readme:lost-answer.test.ts');
