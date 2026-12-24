---
title: Connect GitHub
description: Create a GitHub App with a few clicks, or use a token.
---

With GitHub connected, agents can push code and open pull requests, a workflow can merge them, and your issues can become tasks.

## The quick way: a GitHub App

A GitHub App is your own private helper account on GitHub. It reaches only the repositories you choose, and each key it gives to an agent ends within an hour.

1. Open **Settings → Connections** and select **Create GitHub App**.
2. Enter a name that nobody else uses on GitHub, such as `yourname-crewfloor`. If the repositories belong to an organization, enter that too.
3. Select **Continue on GitHub**. GitHub shows the app with the right permissions filled in. Create it.
4. GitHub sends you back to Crewfloor. When it says the app is connected, select **Install it on your repositories** and choose them.

Finish within an hour, because the link works only once. If it expired, start again.

## Use it for a project

1. Open **Settings → Projects** and open the project's **Settings**.
2. Pick the app under **Code host connection**.

Agents in that project now push and open pull requests as the app. To let Crewfloor merge them, see [Pull requests](../pull-requests/).

## Use it for issues

[Add a tracker](../trackers/), choose **GitHub** and pick the app as the connection.

## The other way: a token

A token is enough if you only want to bring in issues.

1. Create a [fine-grained token](https://github.com/settings/personal-access-tokens) for the repository with **Issues: Read and write**.
2. In Crewfloor, add a connection of the kind **GitHub token**, paste it and select **Test**.

For pushing and merging, use the app. Fine-grained tokens can't read the results of a pull request's checks, so merging with one fails.

## Make the app by hand

You only need this if the button doesn't work for you.

1. On GitHub, open **Settings → Developer settings → GitHub Apps** and select **New GitHub App**. Turn webhooks off.
2. Under repository permissions, set **Contents**, **Pull requests** and **Issues** to read and write, and **Checks**, **Commit statuses** and **Actions** to read.
3. Create it, note the **App ID** and generate a private key. GitHub downloads a file.
4. Select **Install App** and choose the repositories.
5. In Crewfloor, add a connection of the kind **GitHub App**. Enter the App ID and paste everything in the file as the private key.

## If something goes wrong

| It says                                           | Do this                                                                                  |
| ------------------------------------------------- | ---------------------------------------------------------------------------------------- |
| "The GitHub App is not installed on …"            | Open the app on GitHub, select **Install App** and add that repository.                  |
| "The GitHub App link expired or was already used" | Select **Create GitHub App** again with another name, or delete the first app on GitHub. |

To end the access, remove the connection in Crewfloor and delete the app on GitHub.
