// Private subprocess protocol for plain-node QA scripts. Never expose this as an HTTP route.
import nextEnv from '@next/env';
const { loadEnvConfig } = nextEnv;
import { createPairingTicket } from '../src/lib/server/owner-access';
loadEnvConfig(process.cwd(), process.env.NODE_ENV !== 'production');
process.stdout.write(JSON.stringify({ code: createPairingTicket() }));
