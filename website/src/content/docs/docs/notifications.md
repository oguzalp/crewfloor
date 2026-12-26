---
title: Get notified
description: Hear from Crewfloor in your browser, in Slack or on your phone when an agent needs you.
---

An agent that waits for your answer waits until you see it. Notifications tell you when you are looking at something else.

Open **Settings → Notifications**.

## In this browser

Turn on the switch next to **This browser** and allow notifications when the browser asks. You then get a system notification while Crewfloor is open in a tab, also in the background. Select it to open the request.

This counts for the browser you are using. With several tabs open, only one of them tells you. In a tab you haven't looked at for a while, the browser can delay a notification by up to a minute.

If the browser blocks notifications, allow them for Crewfloor in the browser's site settings and turn the switch on again.

## On your phone

[ntfy](https://ntfy.sh) is a free app that shows messages on your phone.

1. Install the ntfy app and subscribe to a topic. Anyone who knows the topic's name can read it, so pick one nobody can guess.
2. In Crewfloor, select **Add webhook**, give it a name and choose **ntfy (phone)**.
3. As **Address**, enter `https://ntfy.sh/` followed by your topic.
4. Select **Add webhook**, then **Send test**.

The message has a link to Crewfloor. If Crewfloor runs only on your own computer, the link opens there but not on your phone.

## In Slack

1. In Slack, create an app with an [incoming webhook](https://docs.slack.dev/messaging/sending-messages-using-incoming-webhooks/) for the channel you want, and copy its address.
2. In Crewfloor, select **Add webhook**, choose **Slack** and paste the address.
3. Select **Send test**.

For any other service, choose **JSON**. It gets the title, the text and a link.

Only admins and the owner see webhooks.

## Choose what you hear about

| Event                 | When                                                                                        | At first |
| --------------------- | ------------------------------------------------------------------------------------------- | -------- |
| **Needs you**         | An approval, a question, a stopped workflow, a budget limit, a quiet run, an offline runner | On       |
| **Run failed**        | A run failed or was interrupted                                                             | On       |
| **Workflow finished** | A task went through its whole workflow                                                      | Off      |
| **Run finished**      | Every run that completes                                                                    | Off      |

Things that happen within a few seconds come as one message. If you answer a request right away, nothing is sent.

A message names the agent and the task. It never holds a command, code or an error text, so you answer in Crewfloor.

## When a run goes quiet

Sometimes an agent hangs: it still says **Running**, but nothing happens. After 20 minutes without activity you get one **Needs you** message, and the run page shows **No activity for 20 min** with the last thing the agent did.

Crewfloor doesn't stop the run, because a long build looks the same. Open the run and select **Cancel run** if you want it to end.

You also get one message when work has waited that long because the [runner](../words/) is offline.

To change the time or turn this off, open **Settings → Policies → Warn about quiet runs after**.

## If nothing arrives

Look at the webhook under **Last message**. If sending failed, the reason is there. Crewfloor tries each message three times. Then select **Edit** to correct the address.
