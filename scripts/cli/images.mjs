import { installed, writeMarker } from './install.mjs';
import { read, run } from './system.mjs';

const NAMES = ['api', 'worker', 'web'];
// The names Compose gives the images it builds, so every other `docker compose` call finds these too.
const localName = (name) => `crewfloor-${name}:latest`;
const remoteName = (name, version) =>
  `ghcr.io/oguzalp/crewfloor-${name}:${version.replace(/^v/, '')}`;

/**
 * True when Docker has the installed release's ready-made images, pulling them once per release.
 * False means "build from the checkout": a clone, a release without images, or no connection.
 */
export async function imagesReady(root, { ask = read, pull = run, log = console.log } = {}) {
  const marker = await installed(root);
  if (!marker) return false;
  const present = () =>
    NAMES.every((n) => ask('docker', ['image', 'inspect', localName(n)]) !== null);
  if (marker.images === marker.version && present()) return true;
  log(`Downloading Crewfloor ${marker.version} images…`);
  try {
    for (const n of NAMES) pull('docker', ['pull', '--quiet', remoteName(n, marker.version)]);
  } catch {
    log(
      'Ready-made images are not available, so Docker builds them here. This takes a few minutes.',
    );
    // A build reuses the same names, so they no longer stand for a pulled release.
    await writeMarker(root, { ...marker, images: null });
    return false;
  }
  // Renamed only when all three are here: a half-finished download never mixes two releases.
  for (const n of NAMES) {
    pull('docker', ['tag', remoteName(n, marker.version), localName(n)]);
    ask('docker', ['rmi', remoteName(n, marker.version)]);
  }
  await writeMarker(root, { ...marker, images: marker.version });
  return true;
}
