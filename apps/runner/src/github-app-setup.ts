import { z } from 'zod';
import { sealSecret, type GithubAppConvertResult } from '@crewfloor/shared';
import { API } from './github.js';
import { runnerKey } from './runner-key.js';

const conversionSchema = z
  .object({
    id: z.number(),
    slug: z.string(),
    html_url: z.string(),
    pem: z.string().includes('PRIVATE KEY'),
  })
  .passthrough();

/**
 * #8c: turns the manifest flow's one-time `code` into the new App (`POST /app-manifests/{code}/
 * conversions`, no auth) and seals its private key to this runner's key at once. The client and
 * webhook secrets are dropped: Crewfloor uses neither.
 */
export async function convertManifest(
  code: string,
  request: typeof fetch = fetch,
): Promise<GithubAppConvertResult> {
  try {
    const response = await request(`${API}/app-manifests/${encodeURIComponent(code)}/conversions`, {
      method: 'POST',
      redirect: 'manual',
      headers: {
        Accept: 'application/vnd.github+json',
        'X-GitHub-Api-Version': '2022-11-28',
        'User-Agent': 'crewfloor',
      },
    });
    const text = await response.text().catch(() => '');
    if (!response.ok)
      return {
        error: `GitHub ${response.status} converting the App: the code is single-use and expires after an hour; create the App again`,
      };
    const app = conversionSchema.parse(JSON.parse(text));
    const { keyId, publicKey } = runnerKey();
    return {
      appId: String(app.id),
      slug: app.slug,
      htmlUrl: app.html_url,
      sealed: await sealSecret(app.pem, { keyId, publicKey }),
      keyId,
    };
  } catch (e) {
    return {
      error: `GitHub App conversion failed: ${e instanceof Error ? e.message.slice(0, 200) : 'unknown error'}`,
    };
  }
}
