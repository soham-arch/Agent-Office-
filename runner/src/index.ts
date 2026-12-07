import { randomUUID } from 'node:crypto';
import { join, resolve } from 'node:path';
import type { RunStatus } from '../../shared/types.js';
import { createSupabaseStoreFromEnv } from './db.js';
import { EventLogger } from './events.js';
import { createOfficeGraph } from './graph.js';
import { cleanupWorkspace, createThrowawayWorkspace } from './workspace.js';

async function main() {
  const args = process.argv.slice(2);
  const keepWorkspace = args.includes('--keep-workspace');
  const prompt = args.filter((a) => a !== '--keep-workspace').join(' ').trim();

  if (!prompt) {
    console.error('Usage: npm start -- "<task prompt>" [--keep-workspace]');
    process.exit(1);
  }

  const runId = randomUUID();
  const createdAt = new Date().toISOString();
  const workspaceDir = createThrowawayWorkspace(runId);
  const logFilePath = resolve(process.cwd(), 'logs', `${runId}.jsonl`);
  const store = createSupabaseStoreFromEnv();
  const published = process.env.PUBLISH_RUNS === 'true';

  const logger = new EventLogger(
    runId,
    logFilePath,
    [workspaceDir, process.cwd()],
    store ? (event) => store.insertEvent(event) : undefined,
  );

  let finalStatus: RunStatus = 'running';

  if (store) {
    await store.createRun({
      id: runId,
      prompt,
      status: 'running',
      published,
      created_at: createdAt,
    });
  }

  logger.emit('runner', 'run_started', { prompt });

  try {
    const graph = createOfficeGraph({ logger, store });
    const finalState = await graph.invoke({
      runId,
      prompt,
      workspaceDir,
      tasks: [],
      currentTaskIndex: 0,
      lastTestPassed: false,
      lastTestOutput: '',
      lastRejectionReason: null,
      runStatus: 'running',
    });

    finalStatus =
      finalState.runStatus === 'needs_boss' ? 'needs_boss' : 'completed';

    logger.emit('runner', 'run_finished', {
      status: finalStatus,
      tasks: finalState.tasks.map((t) => ({
        id: t.id,
        title: t.title,
        status: t.status,
        retries: t.retries,
      })),
    });

    if (store) {
      await store.updateRunStatus(runId, finalStatus);
    }

    if (finalStatus === 'needs_boss') {
      process.exitCode = 2;
    }
  } catch (err) {
    finalStatus = 'failed';
    const message = err instanceof Error ? err.message : String(err);
    logger.emit('runner', 'run_finished', {
      status: finalStatus,
      error: message,
    });
    if (store) {
      await store.updateRunStatus(runId, finalStatus);
    }
    process.exitCode = 1;
  } finally {
    await logger.flush();
    if (!keepWorkspace) {
      cleanupWorkspace(workspaceDir);
    } else {
      console.error(`Workspace kept at: ${join(workspaceDir)}`);
    }
  }
}

main();
