/** Labels and form hints per connection kind (the Settings → Connections dialog). */
export const connectionKinds: Record<string, string> = {
  anthropic_key: 'Anthropic API key',
  openrouter_key: 'OpenRouter API key',
  claude_local_login: 'Claude Code: your own sign-in on the runner host',
  codex_local_login: 'Codex: your own sign-in on the runner host',
  github_token: 'GitHub token (Issues read/write)',
  github_app: 'GitHub App (private key; per-repository tokens)',
  gitlab_token: 'GitLab access token (api scope: merge requests)',
  bitbucket_token: 'Bitbucket API or access token (pull requests read/write)',
  linear_key: 'Linear API key (issues read/write)',
  jira_token: 'Jira API token (issues read/write)',
  asana_token: 'Asana personal access token (tasks read/write)',
  notion_token: 'Notion integration token (pages read/update/comment)',
};
export const envPlaceholders: Record<string, string> = {
  github_token: 'GITHUB_TOKEN',
  github_app: 'GITHUB_APP_PRIVATE_KEY',
  gitlab_token: 'GITLAB_TOKEN',
  bitbucket_token: 'BITBUCKET_TOKEN',
  linear_key: 'LINEAR_API_KEY',
  jira_token: 'JIRA_API_TOKEN',
  asana_token: 'ASANA_ACCESS_TOKEN',
  notion_token: 'NOTION_API_TOKEN',
};

export const basePlaceholders: Record<string, string> = {
  openrouter_key: 'https://openrouter.ai/api/v1',
  gitlab_token: 'https://gitlab.com', // #75: empty = gitlab.com
};
