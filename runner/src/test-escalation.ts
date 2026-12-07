import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { resolve } from 'node:path';
import type { AgyOptions, AgyResult } from './agy.js';
import { EventLogger } from './events.js';
import { createOfficeGraph } from './graph.js';
import { cleanupWorkspace, createThrowawayWorkspace } from './workspace.js';

async function main() {
  const runId = randomUUID();
  const workspaceDir = createThrowawayWorkspace(runId);
  const logFilePath = resolve(process.cwd(), 'logs', `escalation-${runId}.jsonl`);
  const logger = new EventLogger(runId, logFilePath, [
    workspaceDir,
    process.cwd(),
  ]);

  let backendCalls = 0;

  const mockAgy = async (options: AgyOptions): Promise<AgyResult> => {
    if (options.mode === 'plan') {
      return {
        ok: true,
        exitCode: 0,
        timedOut: false,
        stderr: '',
        responseText: JSON.stringify({
          tasks: [
            {
              title: 'Implement impossible widget',
              criteria: ['Returns 42 on all inputs'],
            },
          ],
        }),
      };
    }

    if (options.prompt.includes('QA engineer')) {
      return {
        ok: true,
        exitCode: 0,
        timedOut: false,
        stderr: '',
        responseText: 'Wrote tests/task-1.test.mjs',
      };
    }

    backendCalls += 1;
    return {
      ok: true,
      exitCode: 0,
      timedOut: false,
      stderr: '',
      responseText: `Backend attempt #${backendCalls}`,
    };
  };

  const forcedFailTests = async () => ({
    exitCode: 1,
    stdout: 'TAP version 13\nnot ok 1 - forced failure',
    stderr: 'AssertionError: expected 0 to equal 42',
    timedOut: false,
  });

  logger.emit('runner', 'run_started', {
    prompt: 'Forced failure escalation test',
  });

  try {
    const graph = createOfficeGraph({
      logger,
      runAgy: mockAgy,
      runTests: forcedFailTests,
    });

    const finalState = await graph.invoke({
      runId,
      prompt: 'Forced failure escalation test',
      workspaceDir,
      tasks: [],
      currentTaskIndex: 0,
      lastTestPassed: false,
      lastTestOutput: '',
      lastRejectionReason: null,
      runStatus: 'running',
    });

    logger.emit('runner', 'run_finished', {
      status: finalState.runStatus,
      tasks: finalState.tasks,
    });

    assert.equal(backendCalls, 3, 'Expected 1 initial attempt + 2 retries = 3 Backend calls');
    assert.equal(finalState.runStatus, 'needs_boss', 'Expected runStatus to be needs_boss');
    assert.equal(finalState.tasks[0]?.status, 'needs_boss', 'Expected task status to be needs_boss');
    assert.equal(finalState.tasks[0]?.retries, 2, 'Expected retries to be 2');

    const events = logger.getAll();
    const failedEvents = events.filter((e) => e.type === 'test_failed');
    const escalatedEvents = events.filter((e) => e.type === 'escalated');

    assert.equal(failedEvents.length, 3, 'Expected 3 test_failed events');
    assert.equal(escalatedEvents.length, 1, 'Expected 1 escalated event');

    console.log('\nPASS: Escalation test verified (1 attempt + 2 retries -> needs_boss).');
  } finally {
    cleanupWorkspace(workspaceDir);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
