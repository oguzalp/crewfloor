import { z } from 'zod';
import { sealedSecretSchema, keyIdSchema } from './sealed';

/**
 * #8c: "Create GitHub App" through GitHub's manifest flow. The browser posts the manifest to
 * GitHub, GitHub sends a one-time code back to the callback, and the runner converts the code, so
 * the App's private key is sealed on the runner and the API never sees it.
 */
export const githubAppSetupRequestSchema = z.object({
  // GitHub App names: up to 34 characters, unique on GitHub.
  name: z.string().trim().min(1).max(34),
  // Create the App under this organization instead of the signed-in user.
  org: z
    .string()
    .regex(/^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$/, 'Invalid organization')
    .nullable()
    .default(null),
});
export type GithubAppSetupRequest = z.infer<typeof githubAppSetupRequestSchema>;

/** What the App asks for: the merge gate, revert check, Issues sync and runs (#8a, #8b). */
export const GITHUB_APP_PERMISSIONS = {
  contents: 'write',
  pull_requests: 'write',
  issues: 'write',
  checks: 'read',
  // #178: the logs of failed checks, for the merge step's way back to an agent.
  actions: 'read',
  statuses: 'read',
  metadata: 'read',
} as const;

export const GITHUB_APP_CALLBACK = '/api/v1/github-app/callback';

/**
 * The manifest GitHub reads; `origin` is Crewfloor's web address (`WEB_ORIGIN`), where GitHub
 * sends the browser back. No `hook_attributes`: GitHub refuses a hook URL it cannot reach, such as
 * 127.0.0.1, even for an inactive hook, and Crewfloor uses no webhooks.
 */
export function githubAppManifest(request: GithubAppSetupRequest, origin: string) {
  origin = origin.replace(/\/$/, '');
  return {
    name: request.name,
    url: origin,
    redirect_url: `${origin}${GITHUB_APP_CALLBACK}`,
    public: false,
    default_permissions: GITHUB_APP_PERMISSIONS,
    default_events: [],
  };
}

/** Where the browser posts the manifest form. */
export const githubAppFormAction = (org: string | null, state: string) =>
  `https://github.com/${org ? `organizations/${org}/` : ''}settings/apps/new?state=${encodeURIComponent(state)}`;

/** The `github-app.convert` runner command: the one-time code GitHub sent back. */
export const githubAppConvertCommandSchema = z.object({
  code: z.string().regex(/^[A-Za-z0-9_-]{1,200}$/, 'Invalid GitHub code'),
});

/** The runner's answer: the new App, its private key sealed to the runner key, or why it failed. */
export const githubAppConvertResultSchema = z.union([
  z.object({
    appId: z.string().regex(/^\d{1,12}$/),
    slug: z.string().min(1).max(100),
    htmlUrl: z.string().url().startsWith('https://github.com/'),
    sealed: sealedSecretSchema,
    keyId: keyIdSchema,
  }),
  z.object({ error: z.string().min(1) }),
]);
export type GithubAppConvertResult = z.infer<typeof githubAppConvertResultSchema>;

/** The setup's state as the Connections page shows it; never holds a key. */
export const githubAppSetupStateSchema = z.object({
  status: z.enum(['started', 'converting', 'done', 'failed']),
  state: z.string(),
  name: z.string(),
  at: z.string(),
  commandId: z.string().nullable().default(null),
  connectionId: z.string().nullable().default(null),
  slug: z.string().nullable().default(null),
  installUrl: z.string().nullable().default(null),
  error: z.string().nullable().default(null),
});
export type GithubAppSetupState = z.infer<typeof githubAppSetupStateSchema>;
