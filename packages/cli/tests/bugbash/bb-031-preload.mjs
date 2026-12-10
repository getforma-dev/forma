// BB-031's race, made deterministic: the launch folder (BB031_LAUNCH) is
// removed at the moment the process first starts the esbuild binary, which is
// when a concurrent `rm -r` in the triage's sweep made the spawn fail.
import cp from 'node:child_process';
import { rmdirSync } from 'node:fs';

const launch = process.env.BB031_LAUNCH;
const spawn = cp.spawn;
let done = false;
cp.spawn = function (command, ...rest) {
  if (!done && launch && String(command).includes('esbuild')) {
    done = true;
    try {
      rmdirSync(launch);
    } catch {
      // Already gone.
    }
  }
  return spawn.call(this, command, ...rest);
};
