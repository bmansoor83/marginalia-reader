import { spawn } from 'node:child_process';
import nextEnv from '@next/env';
const { loadEnvConfig } = nextEnv;
import { createPairingTicket } from '../src/lib/server/owner-access';

const mode = process.argv[2];
if (mode !== 'dev' && mode !== 'start') throw new Error('Expected dev or start.');
loadEnvConfig(process.cwd(), mode === 'dev');
const pair = createPairingTicket();
console.log(`\nYour private reader: http://127.0.0.1:4380/pair#${pair}\nOpen this one-time link within five minutes. Already paired browsers can open http://127.0.0.1:4380.\n`);
const child = spawn(process.execPath, ['node_modules/next/dist/bin/next', mode, '--hostname', '127.0.0.1', '--port', '4380'], { stdio: 'inherit', windowsHide: true });
for (const signal of ['SIGINT', 'SIGTERM'] as const) process.on(signal, () => child.kill(signal));
child.on('exit', code => { process.exitCode = code ?? 1; });
