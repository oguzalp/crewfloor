import fs from 'node:fs/promises';
import { defineConfig } from 'astro/config';
import starlight from '@astrojs/starlight';
import { site, repo, demo } from './site.mjs';

const url = new URL(site);

/**
 * Serves the installer from its one source, scripts/install.sh, as <site>/install.sh.
 * In CI a missing file fails the build, so the site is never published with a dead install command.
 */
const installScript = {
  name: 'crewfloor-install-script',
  hooks: {
    'astro:build:done': async ({ dir, logger }) => {
      try {
        await fs.copyFile(
          new URL('../scripts/install.sh', import.meta.url),
          new URL('install.sh', dir),
        );
        logger.info('install.sh copied');
      } catch (e) {
        if (e.code !== 'ENOENT' || process.env.CI) throw e;
        logger.info('No scripts/install.sh, skipped');
      }
    },
  },
};

export default defineConfig({
  site: url.origin,
  base: url.pathname,
  trailingSlash: 'always',
  integrations: [
    starlight({
      title: 'Crewfloor',
      description: 'Run a team of AI agents from your own computer.',
      logo: { src: './src/mark.svg', alt: '' },
      favicon: '/favicon.svg',
      customCss: [
        '@fontsource-variable/geist',
        '@fontsource-variable/geist-mono',
        './src/styles/tokens.css',
        './src/styles/docs.css',
      ],
      social: [
        { icon: 'rocket', label: 'Live demo', href: demo },
        { icon: 'github', label: 'GitHub', href: repo },
      ],
      editLink: { baseUrl: `${repo}/edit/main/website/` },
      sidebar: [
        {
          label: 'Start here',
          items: ['docs', 'docs/install', 'docs/first-task', 'docs/tour', 'docs/words'],
        },
        {
          label: 'Everyday use',
          items: [
            'docs/projects',
            'docs/agents',
            'docs/tasks',
            'docs/ceo-and-chat',
            'docs/approvals',
            'docs/results',
          ],
        },
        {
          label: 'Connect your accounts',
          items: [
            'docs/connections',
            'docs/ai-accounts',
            'docs/connect-github',
            'docs/connect-gitlab',
            'docs/connect-bitbucket',
            'docs/connect-linear',
            'docs/connect-jira',
            'docs/connect-asana',
            'docs/connect-notion',
          ],
        },
        {
          label: 'Do more',
          items: [
            'docs/trackers',
            'docs/workflows',
            'docs/workflow-steps',
            'docs/pull-requests',
            'docs/schedules',
            'docs/skills-and-tools',
            'docs/apps',
            'docs/costs',
            'docs/notifications',
            'docs/voice',
            'docs/other-sessions',
            'docs/team',
          ],
        },
        {
          label: 'Help',
          items: [
            'docs/settings',
            'docs/maintenance',
            'docs/safety',
            'docs/troubleshooting',
            'docs/faq',
          ],
        },
      ],
    }),
    installScript,
  ],
});
