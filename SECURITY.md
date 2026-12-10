# Security policy

Crewfloor runs on your own machine and drives coding agents that can read and change your files, so security reports matter to us.

## Reporting a vulnerability

Please **do not open a public issue** for a security problem. Report it privately through GitHub: on [oguzalp/crewfloor](https://github.com/oguzalp/crewfloor), open the **Security** tab and choose **Report a vulnerability**.

Include what you found, how to reproduce it, the affected version or commit, and the impact you expect. Never include real API keys, tokens or private code; redact them.

You can expect an acknowledgement within a week. We will keep you informed while we fix it and credit you in the release notes unless you prefer otherwise.

## Supported versions

Crewfloor is pre-1.0. Only the latest commit on `master` receives security fixes.

## Scope

In scope: the web app, API, worker, host runner and shared packages in this repository, including how they handle provider credentials, authentication between browser, API and runner, approvals and the isolation of runs.

Out of scope: vulnerabilities in the provider CLIs or models themselves (report those to their vendors), and setups that expose Crewfloor beyond loopback, which this release does not support.
