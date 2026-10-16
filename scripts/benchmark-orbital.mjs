import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';

const python = process.env.PYTHON_BIN || (existsSync('.venv/bin/python') ? '.venv/bin/python' :
  existsSync('.venv/Scripts/python.exe') ? '.venv/Scripts/python.exe' : 'python3');
const result = spawnSync(python, ['-m', 'backend.benchmark', ...process.argv.slice(2)], {
  encoding: 'utf8', timeout: 600000, maxBuffer: 5_000_000,
});
if (result.stderr) process.stderr.write(result.stderr);
if (result.stdout) process.stdout.write(result.stdout);
if (result.error) console.error(result.error.message);
process.exit(result.status ?? 1);
