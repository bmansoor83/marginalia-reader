import { createCliCredential, createPairingTicket, revokeOwnerCredentials } from '../src/lib/server/owner-access';
import nextEnv from '@next/env';
const { loadEnvConfig } = nextEnv;

loadEnvConfig(process.cwd(), process.env.NODE_ENV !== 'production');
const command = process.argv[2] || 'pair';
if (command === 'pair') {
  const base = new URL(process.env.EBOOK_TEST_URL || 'http://127.0.0.1:4380');
  if (!['127.0.0.1', 'localhost', '[::1]'].includes(base.hostname) || base.protocol !== 'http:') throw new Error('Pairing requires a local HTTP reader.');
  console.log(`Open this one-time link within five minutes:\n${base.origin}/pair#${createPairingTicket()}`);
} else if (command === 'token') {
  console.log(`CLI credential saved to ${createCliCredential()}. Read it only from a trusted local script.`);
} else if (command === 'revoke') {
  revokeOwnerCredentials();
  console.log('All browser sessions, pairing links and CLI credentials revoked.');
} else throw new Error('Usage: npm run owner -- pair|token|revoke');
