---
title: Pull requests
description: Let agents open pull requests, and let Crewfloor merge them after a review.
---

A pull request is a proposed change to code that someone looks at before it goes in. Agents can open one, and the last step of a workflow can merge it. GitLab calls it a merge request, and it works the same way.

## Before you start

1. Connect [GitHub](../connect-github/), [GitLab](../connect-gitlab/) or [Bitbucket](../connect-bitbucket/).
2. Open **Settings → Projects**, open the project's **Settings** and pick the connection under **Code host connection**.
3. Open the agent that writes the code, select **Edit**, and set **Push branch** under **Permissions** to **Allow** or **Ask**. It is blocked at first.

## Let Crewfloor open one

In a workflow, Crewfloor can open the pull request by itself. The agent only saves its work as commits.

1. Open the workflow and add a step after the one that writes the code.
2. Under **Runs on**, choose **Open the pull request (no agent)**.

If the work comes back for changes later, Crewfloor updates the same pull request. It works with GitHub, GitLab and Bitbucket.

With this step, the agent needs no **Push branch** permission.

## Let an agent open one

You can also leave it to the agent. Say so in the task or in the step of the workflow, for example:

> Push your branch and open a pull request. End your answer with its full link.

The link matters. Crewfloor finds the pull request by it.

Agents always work on their own branch. They can never push to `main` or `master`.

## Let Crewfloor merge

1. Open the workflow and add a step at the end.
2. Under **Runs on**, choose **Merge the pull request (no agent)**.
3. In the step before it, usually the review, choose **It reports a status**, so that only a good review leads to the merge.

Then choose the rules in the project's settings:

| Setting                               | What it does                                                                                                          |
| ------------------------------------- | --------------------------------------------------------------------------------------------------------------------- |
| **Merge policy**                      | **Merge after a passing review** merges by itself. **Ask me before merging** sends you a card.                        |
| **Method**                            | How the changes are combined. **Squash** makes one change of them and is a good default.                              |
| **Required checks**                   | Names of automatic checks that must have passed, separated by commas. Leave it empty to require every check that ran. |
| **Wait for running checks (minutes)** | How long to wait for checks that are still running. It is 60 at first.                                                |

GitLab and Bitbucket can't use the method **Rebase**.

## When it doesn't merge

You get a card in your approvals with the reason. Crewfloor refuses when a check failed, when the code changed after the review, or when GitHub, GitLab or Bitbucket says no. Fix the cause and select **Try again**.

On GitHub, the merge step can also [send the pull request back](../workflow-steps/#send-a-pull-request-back) to an agent by itself.

| It says                                                    | Do this                                                                       |
| ---------------------------------------------------------- | ----------------------------------------------------------------------------- |
| "The GitHub App is not installed on …"                     | Install the app on that repository.                                           |
| "Resource not accessible by personal access token"         | Your token can't read checks. Use a [GitHub App](../connect-github/) instead. |
| "The pull request is in …, but this project's origin is …" | The agent opened it in another repository. Check the project's Git address.   |
| "Pick a GitLab connection for this project"                | Choose one under **Code host connection**.                                    |
