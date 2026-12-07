import { randomUUID } from 'node:crypto';
import { join, resolve } from 'node:path';
import type { RunStatus } from '../../shared/types.js';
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
  const workspaceDir = createThrowawayWorkspace(runId);
  const logFilePath = resolve(process.cwd(), 'logs', `${runId}.jsonl`);
  const logger = new EventLogger(runId, logFilePath, [
    workspaceDir,
    process.cwd(),
  ]);

  let finalStatus: RunStatus = 'running';

  logger.emit('runner', 'run_started', { prompt });

  try {
    const graph = createOfficeGraph({ logger });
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
    process.exitCode = 1;
  } finally {
    if (!keepWorkspace) {
      cleanupWorkspace(workspaceDir);
    } else {
      console.error(`Workspace kept at: ${join(workspaceDir)}`);
    }
  }
}

main();
