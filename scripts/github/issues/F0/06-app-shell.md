---
title: New app shell: rail navigation, top bar, side panel and command bar
labels: type:feat,area:web
---

## Why

The approved prototype replaces the single-page manager with a shell: left rail (Office, Tasks, Runs, Agents, Workflows, Calendar, Skills & Plugins, MCP, Budget, External sessions, Settings), a top bar (project switcher, ⌘K search, agents working, today's spend, approvals, voice, theme, Stop all), a right panel (Activity, Agent, Approvals) and a bottom command bar. Today almost the whole UI lives in one 2,250-line `components/manager.tsx`.

## Depends on

Design tokens and theme from the approved prototype

## Scope — in

- The shell layout with routes per section; screens that already exist (tasks, runs and approvals, agents/presets, skills, schedules, settings, local agents) move into their routes using live data from the existing APIs and SSE stream.
- Split `manager.tsx` into per-screen components (≲200 lines per file).
- Activity panel fed by the existing `/api/v1/events` SSE stream; Approvals panel uses `POST /api/v1/approvals/:id`.
- Stop all: cancels active runs through the existing cancel endpoint and pauses schedules; asks for confirmation.
- Screens that have no backend yet (Office, Workflows, Calendar, MCP, Budget) show an empty state that names the milestone they arrive in.
- The new shell is the default; the classic UI stays available at `/classic` until parity is confirmed in F1.

## Scope — out

- The 3D office (F1), agent editor (F1), budget enforcement (F1), workflows (F2).

## Technical shape

Next.js app router: `app/(shell)/layout.tsx` + one route per section; shared `useEventStream` hook; components under `components/shell/*` and `components/<section>/*`.

## Acceptance criteria

- [ ] Every action available in the classic UI is reachable in the new shell (checklist in the PR).
- [ ] Activity panel shows new events within 1 s of the API emitting them, and recovers after an API restart (SSE `Last-Event-ID`).
- [ ] Stop all cancels active runs and is confirmed before acting.
- [ ] Works at 1280 px and collapses the side panel below 1100 px.
- [ ] No file in `apps/web` over ~200 lines.

## Tests

Playwright: navigate every section, approve/deny an approval, cancel a run, SSE reconnect. Unit tests for the event-stream hook.
