import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';

const python = process.env.PYTHON_BIN || (existsSync('.venv/bin/python') ? '.venv/bin/python' :
  existsSync('.venv/Scripts/python.exe') ? '.venv/Scripts/python.exe' : 'python3');
const result = spawnSync(python, ['-m', 'backend.data_update', ...process.argv.slice(2)], { stdio: 'inherit' });
if (result.error) console.error(result.error.message);
process.exit(result.status ?? 1);
