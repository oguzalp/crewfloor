import { installed, writeMarker } from './install.mjs';
import { CliError, read } from './system.mjs';

const NAMES = ['api', 'worker', 'web'];
// The names Compose gives the images it builds, so every other `docker compose` call finds these too.
const localName = (name) => `crewfloor-${name}:latest`;
const remoteName = (name, version) =>
  `ghcr.io/oguzalp/crewfloor-${name}:${version.replace(/^v/, '')}`;

/** Quiet: a registry's "denied" would only alarm; imagesReady says what happens instead. */
function docker(bin, args) {
  if (read(bin, args) === null) throw new CliError(`docker ${args[0]} failed`);
}

/**
 * Removes the app's images by name. Compose's own `--rmi local` goes by project label and would take
 * the images of another copy along, whatever their names.
 */
export function removeImages(ask = read) {
  for (const n of NAMES) ask('docker', ['rmi', localName(n)]);
}

/**
 * True when Docker has the installed release's ready-made images, pulling them once per release.
 * False means "build from the checkout": a clone, a release without images, or no connection.
 */
export async function imagesReady(root, { ask = read, pull = docker, log = console.log } = {}) {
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
