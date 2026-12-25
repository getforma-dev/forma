/**
 * How many milliseconds this process has worked. A test that holds work to a limit asks this and not the clock: a clock
 * also counts what other programs do in the meantime, and on a busy machine the test then fails for no reason. Windows
 * counts the work of a process in steps of 16 ms, so there it is the clock after all.
 */
export function worked(): number {
  if (process.platform === 'win32') return performance.now();
  const { user, system } = process.cpuUsage();
  return (user + system) / 1000;
}
