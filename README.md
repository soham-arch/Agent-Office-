# Agent Office

A portfolio web app where AI agents work together as a software engineering team and you are the boss.

Submit a task prompt, watch **Manager**, **QA**, and **Backend** collaborate in real time, and review or replay every step from an event log.

## How It Works

1. **You submit a prompt** (e.g. `"Build a todo API with auth"`).
2. **Manager** splits the request into small subtasks with acceptance criteria.
3. **QA** writes automated tests from those acceptance criteria.
4. **Backend** implements code in `src/` to satisfy the tests (without touching QA's tests).
5. **The runner executes the tests** — exit code decides pass or fail, not an agent's opinion.
6. **On failure**, QA rejects with the error output and Backend retries (up to **2 retries**).
7. **Still failing?** The task is marked `needs_boss` and escalated to you.
8. **Everything is an event** — `run_started`, `task_created`, `agent_started`, `agent_output`, `test_passed`, `test_failed`, `escalated`, and `run_finished`.

## Tech Stack

- **Runner:** Node.js, TypeScript, LangGraph.js (`@langchain/langgraph`), Antigravity CLI (`agy -p`)
- **Shared types:** TypeScript (`/shared`)
- **Web & Database (upcoming phases):** Next.js (App Router), Tailwind CSS, Supabase (Postgres + Realtime)

## Project Structure

```text
Agent Office/
├── AGENTS.md          # Master spec and phased build plan
├── shared/            # Shared TypeScript types (Run, Task, AgentOfficeEvent)
└── runner/            # Local LangGraph.js runner & CLI
    └── src/
        ├── index.ts           # CLI entry point
        ├── graph.ts           # LangGraph state machine
        ├── agy.ts             # Antigravity CLI wrapper
        ├── workspace.ts       # Throwaway workspace, test runner, tamper guard
        ├── events.ts          # JSONL event logger
        ├── redact.ts          # Secret & local path redaction
        └── test-escalation.ts # Forced-failure retry & escalation test
```

## Running Phase 1 Locally

### Prerequisites
- Node.js 22+ (tested on Node v24)
- Antigravity CLI (`agy`) installed and authenticated on your `PATH`

### Setup & Build
```bash
cd runner
npm install
npm run build
```

### Run the Escalation Test (Forced Failure)
Verifies 1 initial attempt + 2 retries followed by `needs_boss` escalation:
```bash
npm run test:escalation
```

### Run a Real Task End-to-End
```bash
npm start -- "Create a slugify utility in src/slugify.mjs"
```
Events are streamed as JSON to stdout and saved under `runner/logs/<runId>.jsonl`.

## Safety & Isolation

- Each run executes inside an isolated throwaway directory in the OS temp folder.
- Sensitive environment variables are stripped from agent and test child processes.
- QA's `tests/` directory is snapshotted before Backend runs; any modification or deletion by Backend is detected and restored.
- Secrets and local file paths are redacted before events are written.

## Roadmap

- [x] **Phase 1: Core loop (terminal only)** — LangGraph runner, `agy -p` integration, JSON event logging, retry & escalation.
- [ ] **Phase 2: Persistence** — Supabase schema, RLS policies, runner writes events to Postgres.
- [ ] **Phase 3: Dashboard** — Run list, task board, and live activity feed.
- [ ] **Phase 4: Office** — Top-down office floor plan and event-driven micro-interactions.
- [ ] **Phase 5: Replay & scorecard** — Play/pause/speed controls and task metrics.
- [ ] **Phase 6: Polish & ship** — Empty/error states, accessibility, demo replay landing view, deployment.
