import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';

await import('./build.mjs');
const python = process.env.PYTHON_BIN || (existsSync('.venv/bin/python') ? '.venv/bin/python' : 'python3');
const server = spawn(python, ['-m', 'uvicorn', 'backend.main:app', '--host', '127.0.0.1',
  '--port', process.env.PORT || '8000', '--reload', '--reload-dir', 'backend'], { stdio: 'inherit' });
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => server.kill(signal));
server.on('exit', code => process.exit(code ?? 0));
