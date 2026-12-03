import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';

const npm = process.platform === 'win32' ? 'npm.cmd' : 'npm';
const python = process.env.PYTHON_BIN || (existsSync('.venv/bin/python') ? '.venv/bin/python' :
  existsSync('.venv/Scripts/python.exe') ? '.venv/Scripts/python.exe' : 'python3');
const env = { ...process.env, PYTHON_BIN: python };
const scripts = ['typecheck', 'build', 'test:forecast', 'test:orbital', 'test:bundle', 'test:sources',
  'test:catalog', 'test:timezone', 'test:startup', 'test:earth', 'test:visuals', 'test:recovery', 'test:night-ground', 'test:maps', 'test:map-labels', 'test:satellite-clusters'];
for (const [command, args] of [...scripts.map(script => [npm, ['run', script]]),
  [python, ['-m', 'pytest', 'backend/tests', '-q']], [python, ['-m', 'pip', 'check']], [npm, ['run', 'smoke:offline']]]) {
  const result = spawnSync(command, args, { stdio: 'inherit', env, timeout: 180000, shell: process.platform === 'win32' && command === npm });
  if (result.error) console.error(result.error.message);
  if (result.status !== 0) process.exit(result.status || 1);
}
console.log('Automated release checks passed. Browser, screenshots, performance, license, and publication checks are separate.');
