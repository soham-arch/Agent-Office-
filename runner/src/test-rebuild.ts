import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { resolve } from 'node:path';
import { rebuildRunFromEvents } from '../../shared/rebuild.js';
import type { AgyOptions, AgyResult } from './agy.js';
import { EventLogger } from './events.js';
import { createOfficeGraph } from './graph.js';
import { cleanupWorkspace, createThrowawayWorkspace } from './workspace.js';

async function testCompletedRunRebuild() {
  const runId = randomUUID();
  const workspaceDir = createThrowawayWorkspace(runId);
  const logFilePath = resolve(process.cwd(), 'logs', `rebuild-ok-${runId}.jsonl`);
  const logger = new EventLogger(runId, logFilePath, [workspaceDir, process.cwd()]);

  const mockAgy = async (options: AgyOptions): Promise<AgyResult> => {
    if (options.mode === 'plan') {
      return {
        ok: true,
        exitCode: 0,
        timedOut: false,
        stderr: '',
        responseText: JSON.stringify({
          tasks: [
            { title: 'Task A', criteria: ['Criterion A'] },
            { title: 'Task B', criteria: ['Criterion B'] },
          ],
        }),
      };
    }
    return {
      ok: true,
      exitCode: 0,
      timedOut: false,
      stderr: '',
      responseText: 'Done',
    };
  };

  let testCall = 0;
  const flakyThenPassTests = async () => {
    testCall += 1;
    // Fail first attempt on Task A, then pass everything else
    if (testCall === 1) {
      return {
        exitCode: 1,
        stdout: 'not ok 1',
        stderr: 'First attempt failed',
        timedOut: false,
      };
    }
    return {
      exitCode: 0,
      stdout: 'ok 1',
      stderr: '',
      timedOut: false,
    };
  };

  logger.emit('runner', 'run_started', { prompt: 'Build two tasks' });

  try {
    const graph = createOfficeGraph({
      logger,
      runAgy: mockAgy,
      runTests: flakyThenPassTests,
    });

    const finalState = await graph.invoke({
      runId,
      prompt: 'Build two tasks',
      workspaceDir,
      tasks: [],
      currentTaskIndex: 0,
      lastTestPassed: false,
      lastTestOutput: '',
      lastRejectionReason: null,
      runStatus: 'running',
    });

    const finalStatus =
      finalState.runStatus === 'needs_boss' ? 'needs_boss' : 'completed';
    logger.emit('runner', 'run_finished', { status: finalStatus });

    const rebuilt = rebuildRunFromEvents(logger.getAll());
    assert.ok(rebuilt.run, 'Rebuilt run should exist');
    assert.equal(rebuilt.run.id, runId);
    assert.equal(rebuilt.run.prompt, 'Build two tasks');
    assert.equal(rebuilt.run.status, 'completed');
    assert.equal(rebuilt.tasks.length, 2);
    assert.equal(rebuilt.tasks[0].title, 'Task A');
    assert.equal(rebuilt.tasks[0].status, 'done');
    assert.equal(rebuilt.tasks[0].retries, 1);
    assert.equal(rebuilt.tasks[1].title, 'Task B');
    assert.equal(rebuilt.tasks[1].status, 'done');
    assert.equal(rebuilt.tasks[1].retries, 0);
  } finally {
    cleanupWorkspace(workspaceDir);
  }
}

async function main() {
  await testCompletedRunRebuild();
  console.log('PASS: rebuildRunFromEvents reconstructed full run & task state accurately.');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
