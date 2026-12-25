import dotenv from 'dotenv';
import path from 'node:path';
dotenv.config({ path: path.resolve(import.meta.dirname, '../../../.env'), quiet: true });
export const config = {
  databaseUrl: process.env.DATABASE_URL || 'postgres://agent:agent@127.0.0.1:54329/crewfloor',
  appToken: process.env.APP_TOKEN || '',
  runnerToken: process.env.RUNNER_TOKEN || '',
  origin: process.env.WEB_ORIGIN || 'http://127.0.0.1:4311',
  port: Number(process.env.PORT || 4310),
  // The control plane is not on a runner's host (#69): no local sign-in, no host backup.
  hosted: process.env.CREWFLOOR_HOSTED === 'true',
  // Seals webhook secrets (#68): 32 bytes, base64. Checked when used, so boot never fails on it.
  secretKey: process.env.CREWFLOOR_SECRET_KEY || '',
  // Public demo (docs/DEPLOYMENT.md, "Public demo"): visitors share one read-only viewer account.
  demo: process.env.CREWFLOOR_DEMO === 'true',
};
/** The shared viewer account a demo visitor is signed in as. */
export const DEMO_GUEST = 'guest';
/** RUNNER_TOKEN is optional (a hosted control plane has no co-located runner), but never weak. */
export function assertSecrets() {
  const { appToken, runnerToken } = config;
  if (appToken.length < 24) throw new Error('Run pnpm setup: APP_TOKEN (24+ chars) is required');
  if (runnerToken && (runnerToken.length < 24 || runnerToken === appToken))
    throw new Error('RUNNER_TOKEN must be 24+ chars and differ from APP_TOKEN');
}
/** Why webhook secrets cannot be sealed with this key, or undefined when it is usable. Logged at boot. */
export function secretKeyWarning(key = config.secretKey) {
  if (Buffer.from(key, 'base64').length === 32) return undefined;
  return key
    ? 'CREWFLOOR_SECRET_KEY is not 32 bytes of base64: webhook secrets and notification webhooks cannot be stored'
    : 'CREWFLOOR_SECRET_KEY is not set: webhook secrets and notification webhooks cannot be stored (run pnpm setup)';
}
