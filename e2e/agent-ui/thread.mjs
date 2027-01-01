// How the pages of this lane open their thread, as docs/agent-ui/by-hand-page.md has it.
const LATER = ['THREAD_BUSY', 'TOO_MANY_RUNS', 'TOO_MANY_REQUESTS'];

/** Asks for the thread until the server gives it. A run of another tab may be open for as long as its agent takes, and a test has a limit. */
export async function openThread(replay, limit = Infinity) {
  const end = performance.now() + limit;
  let result = await replay();
  for (let wait = 200; LATER.includes(result.failure?.code) && performance.now() < end; wait = Math.min(2 * wait, 5_000)) {
    await new Promise(resolve => setTimeout(resolve, wait));
    result = await replay();
  }
  return result;
}
