// BB-152's stray writer: something in the process writes to stdout whenever a
// request arrives, as TypeScript's traceResolution did through ts.sys.write.
const on = process.stdin.on;
process.stdin.on = function (event, listener) {
  if (event !== 'data') return on.call(this, event, listener);
  return on.call(this, event, (chunk) => {
    process.stdout.write('BB-152 stray line\n');
    listener.call(this, chunk);
  });
};
