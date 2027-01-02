// CopilotKit runs its middleware on a server, where the module `crypto` is. Here it runs in a page, and this stands in for the
// two things that it uses. It hashes the id of a run only to get a name out of it, so the id itself does as well.
export const randomUUID = (): string => globalThis.crypto.randomUUID();
export const createHash = () => ({
  update: (text: string) => ({ digest: () => ({ toString: () => [...new TextEncoder().encode(text)].map(byte => byte.toString(16).padStart(2, '0')).join('') }) }),
});
