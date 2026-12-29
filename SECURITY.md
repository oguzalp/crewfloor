# Security policy

Crewfloor runs on your own machine and drives coding agents that can read and change your files, so security reports matter to us.

## Reporting a vulnerability

Please **do not open a public issue** for a security problem. Report it privately through GitHub: on [oguzalp/crewfloor](https://github.com/oguzalp/crewfloor), open the **Security** tab and choose **Report a vulnerability**.

Include what you found, how to reproduce it, the affected version or commit, and the impact you expect. Never include real API keys, tokens or private code; redact them.

You can expect an acknowledgement within a week. We will keep you informed while we fix it and credit you in the release notes unless you prefer otherwise.

## Supported versions

Only the [newest release](https://github.com/oguzalp/crewfloor/releases/latest) receives security fixes. Update before you report, if you can, and check that the problem is still there.

## Scope

In scope: the web app, API, worker, host runner and shared packages in this repository, the installer and the published images, both on your own machine and on a server set up as [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md) describes. That includes how they handle provider credentials, sign-in, roles and API tokens, authentication between browser, API and runner, webhooks, approvals and the isolation of runs.

Out of scope:

- Vulnerabilities in the provider CLIs or models themselves. Report those to their vendors.
- Servers reachable from other machines without HTTPS, or set up in another way than the deployment guide.
- What the next section describes as a known limit.

## Known limits

**Agents are not separated from the runner's keys.** Agents run as the same operating system user as the runner. An agent that may run commands can reach what that user can: the provider keys and the runner token on that machine, your other files, and your Git and SSH credentials. Crewfloor refuses direct attempts to read the runner's `.env` and key file, but this check is best effort and can be worked around. A Git worktree keeps changes apart; it is not a sandbox. The reasoning is in [ADR 0002](docs/adr/0002-runner-token-same-os-user.md), and real isolation per run is planned in [#124](https://github.com/oguzalp/crewfloor/issues/124).

Until then:

- Run the runner as its own operating system user or on its own VM when it holds keys you care about, and always on a server.
- Keep **Run commands** on **Ask** until you trust an agent with a job.
- Use provider keys with a spending limit, and code host tokens that reach only the repositories you need.
- Connect only repositories, skills and MCP servers you trust. Text and settings inside them can steer an agent.
- Text from a tracker reaches agents too. If strangers can open issues in the tracker you connect, start work automatically only for issues with a label that your team sets.
- Members can start agents and answer approvals. Give that role only to people you would trust with the runner's machine; others can be viewers.
