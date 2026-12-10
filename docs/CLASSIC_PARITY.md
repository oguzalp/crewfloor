# Classic UI parity

The classic UI (`components/classic/manager.tsx`, route `/classic`) was removed in #44 after this audit. The tag `v0-classic` keeps it. Every user action of the classic UI maps to a shell screen; the last column names the browser spec in `tests/browser/` that covers it.

| Classic action                                                    | Shell equivalent                                                                 | E2E                                           |
| ----------------------------------------------------------------- | -------------------------------------------------------------------------------- | --------------------------------------------- |
| Sign in with the workspace password                               | Login screen (`shell/login.tsx`)                                                 | every spec's `beforeEach`                     |
| Lock workspace                                                    | Settings → This workspace (`settings/storage-panel.tsx`)                         | `classic-parity`                              |
| Sidebar and ⌘K palette: go to a page, launch an agent             | Rail and ⌘K palette (`shell/rail.tsx`, `shell/command-palette.tsx`)              | `shell` (sections, Cmd+K)                     |
| Toggle theme                                                      | Rail theme toggle (`shell/theme-toggle.tsx`)                                     | `shell` (theme toggle)                        |
| Live updates indicator, runner status, connected tools            | Activity panel, rail runner status, Settings → Providers                         | `shell` (activity panel)                      |
| Approvals bell; allow or deny a request                           | Top-bar bell and side panel (`shell/approvals-list.tsx`)                         | `approvals`                                   |
| Dismiss an error                                                  | Shell frame alert (`shell/shell-frame.tsx`)                                      | not covered: no reliable fixture for an error |
| Launch agent (project, provider, model, prompt, base ref, skills) | Launch dialog (`runs/launch-dialog.tsx`), with an agent since #119               | `launch-intent`, `agents`                     |
| Overview: agent activity, recent work, needs attention, up next   | Runs filters, Activity panel, Approvals, Calendar                                | `shell`, `approvals`                          |
| Agents: managed runs list with search, open a run                 | Runs screen (`runs/runs-screen.tsx`, `/runs/<id>`)                               | `tasks-skills`, `approvals`                   |
| Run: transcript, execution timeline (events), usage, diff         | Run detail (`runs/run-detail.tsx`, `runs/run-sections.tsx`)                      | `classic-parity`, `budget`                    |
| Run: cancel                                                       | Run detail                                                                       | `approvals` (cancels a run)                   |
| Run: retry in a new worktree                                      | Run detail; opens the new run                                                    | `classic-parity`                              |
| Run: continue this session                                        | Run detail continue form (`runs/continue-form.tsx`); opens the continuation      | `classic-parity`                              |
| Run: review approvals                                             | Run detail button opens the approvals panel                                      | `approvals`                                   |
| Managed sessions and subagents tree                               | Agents → Managed sessions & subagents (`sessions/session-node.tsx`)              | `classic-parity`                              |
| Local agents panel, view agent details                            | External sessions (`sessions/external-sessions-screen.tsx`), Tasks local cards   | `local-agents`                                |
| Local agent monitoring on or off                                  | External sessions → monitoring (`sessions/local-monitoring.tsx`)                 | `local-agents`                                |
| Tasks: new task, change status, search                            | Tasks (`tasks/`)                                                                 | `tasks-skills`                                |
| Tasks: start linked run, open a linked run                        | Task card (`tasks/task-card.tsx`)                                                | `tasks-skills`                                |
| Skills: create, edit, revisions, search                           | Skills & Plugins (`skills/`)                                                     | `tasks-skills`                                |
| Skills: discover local skills                                     | Skills & Plugins                                                                 | `tasks-skills`                                |
| Skills: import a discovered skill                                 | Skills & Plugins catalog (`skills/skill-catalog.tsx`)                            | not covered: needs a runner-reported skill    |
| Schedules: new, pause or enable, delete                           | Calendar (`calendar/`)                                                           | `classic-parity`, `shell` (stop all)          |
| Settings: add project                                             | Settings → Projects, project switcher                                            | `classic-parity`                              |
| Settings: discover Codex history, connect Claude hooks            | Settings → Projects (`settings/projects-panel.tsx`, `settings/hooks-dialog.tsx`) | `classic-parity`                              |
| Settings: provider connections, execution policy                  | Settings → Runtimes, Connections, Policies                                       | `settings-connections`, `settings-policies`   |
| Settings: event retention                                         | Settings → Policies (`settings/policies-panel.tsx`)                              | `settings-policies`                           |
| Settings: storage and runner errors                               | Settings → Storage (`settings/storage-panel.tsx`)                                | not covered: display only                     |
