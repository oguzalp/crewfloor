import { localProviders, setLocalObservation } from '../apps/runner/src/local-observation.js';
const enabled = process.argv.includes('--enable');
if (!enabled && !process.argv.includes('--disable')) throw new Error('Use --enable or --disable');
for (const provider of localProviders) {
  await setLocalObservation(provider, enabled);
  console.log(`${provider}: global monitoring ${enabled ? 'enabled' : 'disabled'}`);
}
