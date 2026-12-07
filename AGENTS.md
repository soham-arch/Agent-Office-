# Agent Office: master prompt

## How to work
- Implement **only the phase I ask for**, then stop and wait.
- Before coding, inspect the project and give a short plan.
- Keep working features working. No unnecessary dependencies or over-engineering.
- After each phase, build and test, then report changes, decisions, manual steps and open issues.
- Git: once Phase 1 is ready for testing, create the repo, make the initial commit and push to `main`. Later changes go on descriptive branches.

## Product
A portfolio web app where AI agents work as an office team and the user is the boss. A visitor should understand it within 30 seconds.

## Overall flow
1. I submit a task, e.g. "Build a todo API with auth".
2. **Manager** splits it into small subtasks with acceptance criteria.
3. **QA** writes tests from those criteria.
4. **Backend** writes code to satisfy them.
5. The runner executes the tests. Exit code decides pass or fail, not an agent's opinion.
6. On failure, QA rejects with the error output and Backend retries (max 2 retries).
7. Still failing: mark as "needs boss" and wait for me.
8. Every step is saved as an event. The UI is built only from events, so live view and replay share one code path.

## Stack
- Next.js (App Router), TypeScript, Tailwind
- Supabase: Postgres and Realtime
- Local Node runner using LangGraph.js
- Agents run through the Antigravity CLI (`agy -p`). Check `agy --help` for real flags; do not guess them.
- Folders: `/web`, `/runner`, `/shared` (types)

## Data
- `runs`: id, prompt, status, published, created_at
- `tasks`: id, run_id, title, criteria, status, retries
- `events`: id, run_id, task_id, seq, agent, type, payload, created_at
- Event types: `run_started`, `task_created`, `agent_started`, `agent_output`, `test_passed`, `test_failed`, `escalated`, `run_finished`
- Task status: `todo`, `doing`, `rejected`, `needs_boss`, `done`

## Safety requirements
- Only my local runner can start runs. The public site is read-only.
- Anonymous users can read published runs only (row level security).
- Service key stays in the runner's `.env`, never in `/web` or git.
- Each run works in its own throwaway folder, with timeouts on every agent and test process. Pass no secrets to generated code.
- Backend must not edit QA's tests.
- Redact secrets and local file paths before saving events.

## Visual language
- Apple-inspired: clean, minimal, premium. Light and dark themes.
- Top-down floor plan with soft depth. Not pixel art.
- Neutral surfaces, one color per agent, status also shown by icon or text.

## Layout rules
- Desktop: office floor in the center, activity feed on the right, task board below.
- Mobile: stack as office, board, feed.
- One desk per agent, plus a meeting spot for rejections.

## Micro-interactions
- Working: gentle desk pulse and a short status bubble.
- Handoff: a task card travels between desks.
- Rejection: both agents move to the meeting spot.
- Completion: the card settles into Done.
- Respect `prefers-reduced-motion`.

## Do not
- Add login, billing or extra agents.
- Fake activity. Every animation maps to a real event.
- Use heavy 3D, neon gradients or decorative clutter.

## Phases
**Phase 1: Core loop (terminal only).** Runner and LangGraph flow, steps 1 to 7, logging events as JSON.
*Done when:* one real task runs end to end, and a forced failure retries then escalates.

**Phase 2: Persistence.** Supabase schema, security policies, runner writes events.
*Done when:* a run can be fully rebuilt from the database.

**Phase 3: Dashboard.** Run list, task board and live activity feed.
*Done when:* the page updates during a run without refresh.

**Phase 4: Office.** Floor plan and micro-interactions driven by events.
*Done when:* someone can tell who is doing what without reading the feed.

**Phase 5: Replay and scorecard.** Play, pause and speed controls. First-try pass rate, retries and time per task.
*Done when:* a published run plays with my laptop off.

**Phase 6: Polish and ship.** Empty and error states, accessibility, landing view that opens on a demo replay, README, deploy.
*Done when:* a stranger understands the project in 30 seconds on a phone.
