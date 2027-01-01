// What `yours.js` stands for in docs/agent-ui/by-hand-page.md: the dialogs and the API of an application. They are
// the application's own, so the guide shows none of them, and its scripts are compiled against these types.
export declare const api: { book(args: unknown): Promise<{ seat: string }> };
export declare function confirmDialog(options: { title: string; details: unknown; signal: AbortSignal }): Promise<'once' | 'always' | 'no'>;
export declare function approvalDialog(question: string): Promise<boolean>;
