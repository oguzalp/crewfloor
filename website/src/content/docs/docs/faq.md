---
title: Common questions
description: Short answers about cost, privacy and what you need.
---

## Is it free?

Yes. Crewfloor is open source under the Apache 2.0 license. You pay your AI provider for what the agents use.

## Do I need to know how to code?

Not to use it. Installing it takes one command in a terminal, and this guide gives it to you. If your agents write code, someone should be able to check it.

## Can I use my Claude or ChatGPT subscription?

You can use Claude Code or Codex with your own sign-in, on your own computer. On a shared server, agents need API keys. What a subscription allows is up to the provider, so check its terms.

## Which AI models work?

Claude and OpenAI models directly, and the models in OpenRouter's catalog through OpenRouter or OpenCode.

## Does it work on Windows?

Only inside [WSL2](https://learn.microsoft.com/windows/wsl/install), a Linux system for Windows, and we have not tested that yet. macOS and Linux work without extra steps.

## Does it work offline?

No. The app runs on your computer, but the AI models run at your provider.

## Can agents change my files without asking?

In a Git project they write to their own copy, not to your files. In other folders they write to your files directly. You can set **Write files** to **Ask** for any agent. See [Projects](../projects/#how-agents-work-in-a-project).

## Does Crewfloor collect data about me?

No. The app you install has no tracking or analytics. (The public demo is a website, and its host, Cloudflare, measures visits there.) [Safety and privacy](../safety/) explains what agents send to your AI provider and other apps.

## How do I remove it?

Run `crewfloor uninstall`. It keeps your data in case you come back, and it has an option to delete that too. See [Remove Crewfloor](../maintenance/#remove-crewfloor).

## Can I help?

Yes. Report problems, suggest ideas or send changes. Start with the [contributing guide](https://github.com/oguzalp/crewfloor/blob/main/CONTRIBUTING.md).
