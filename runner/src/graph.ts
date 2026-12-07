import { randomUUID } from 'node:crypto';
import { Annotation, END, START, StateGraph } from '@langchain/langgraph';
import type { RunStatus, Task } from '../../shared/types.js';
import { extractJsonFromText, runAgyPrompt } from './agy.js';
import type { SupabaseRunStore } from './db.js';
import type { EventLogger } from './events.js';
import {
  type CommandResult,
  runTestsInWorkspace,
  snapshotTests,
  verifyAndRestoreTests,
} from './workspace.js';

const MAX_RETRIES = 2;

const OfficeState = Annotation.Root({
  runId: Annotation<string>,
  prompt: Annotation<string>,
  workspaceDir: Annotation<string>,
  tasks: Annotation<Task[]>,
  currentTaskIndex: Annotation<number>,
  lastTestPassed: Annotation<boolean>,
  lastTestOutput: Annotation<string>,
  lastRejectionReason: Annotation<string | null>,
  runStatus: Annotation<RunStatus>,
});

export type OfficeGraphState = typeof OfficeState.State;

interface ManagerOutput {
  tasks: Array<{
    title: string;
    criteria: string[];
  }>;
}

export interface GraphDependencies {
  logger: EventLogger;
  store?: SupabaseRunStore | null;
  runAgy?: typeof runAgyPrompt;
  runTests?: (workspaceDir: string) => Promise<CommandResult>;
}

const MANAGER_SCHEMA = {
  type: 'object',
  properties: {
    tasks: {
      type: 'array',
      minItems: 1,
      maxItems: 4,
      items: {
        type: 'object',
        properties: {
          title: { type: 'string' },
          criteria: {
            type: 'array',
            minItems: 1,
            items: { type: 'string' },
          },
        },
        required: ['title', 'criteria'],
        additionalProperties: false,
      },
    },
  },
  required: ['tasks'],
  additionalProperties: false,
};

export function createOfficeGraph(deps: GraphDependencies) {
  const { logger, store } = deps;
  const invokeAgy = deps.runAgy ?? runAgyPrompt;
  const execTests = deps.runTests ?? runTestsInWorkspace;

  async function managerNode(state: OfficeGraphState) {
    logger.emit('manager', 'agent_started', {
      message: 'Splitting prompt into subtasks with acceptance criteria.',
    });

    const managerPrompt = [
      'You are the Manager in a software engineering team.',
      'Break the user request into 1 to 3 small, concrete, sequential subtasks for a Node.js (ESM, .mjs) project.',
      'Keep each subtask focused and testable with Node built-in `node --test` (no external npm dependencies).',
      'Return ONLY valid JSON matching the schema: { "tasks": [{ "title": string, "criteria": string[] }] }.',
      '',
      `User request: ${state.prompt}`,
    ].join('\n');

    const result = await invokeAgy({
      prompt: managerPrompt,
      cwd: state.workspaceDir,
      mode: 'plan',
      timeoutMs: 90_000,
      jsonSchema: MANAGER_SCHEMA,
    });

    if (!result.ok) {
      throw new Error(`Manager failed: ${result.stderr || result.responseText}`);
    }

    const parsed = extractJsonFromText<ManagerOutput>(result.responseText);
    if (!parsed.tasks || parsed.tasks.length === 0) {
      throw new Error('Manager returned no tasks.');
    }

    const tasks: Task[] = parsed.tasks.map((t) => ({
      id: randomUUID(),
      run_id: state.runId,
      title: t.title,
      criteria: t.criteria,
      status: 'todo',
      retries: 0,
    }));

    logger.emit('manager', 'agent_output', {
      taskCount: tasks.length,
    });

    if (store) {
      await store.upsertTasks(tasks);
    }

    for (const task of tasks) {
      logger.emit(
        'manager',
        'task_created',
        {
          title: task.title,
          criteria: task.criteria,
          status: task.status,
        },
        task.id,
      );
    }

    return {
      tasks,
      currentTaskIndex: 0,
      lastRejectionReason: null,
    };
  }

  async function qaWriteTestsNode(state: OfficeGraphState) {
    const task = state.tasks[state.currentTaskIndex];
    const updatedTask: Task = { ...task, status: 'doing' };
    const updatedTasks = state.tasks.map((t, i) =>
      i === state.currentTaskIndex ? updatedTask : t,
    );
    if (store) {
      await store.updateTask(updatedTask);
    }

    logger.emit(
      'qa',
      'agent_started',
      {
        action: 'write_tests',
        taskTitle: task.title,
      },
      task.id,
    );

    const testFileName = `tests/task-${state.currentTaskIndex + 1}.test.mjs`;
    const qaPrompt = [
      'You are the QA engineer in a Node.js ESM project.',
      `Write automated tests in "${testFileName}" using Node's built-in "node:test" and "node:assert/strict".`,
      'Do NOT implement the production code in src/; only write the test file.',
      'Import the module(s) you expect Backend to create under "../src/..." (document the exact expected file path and exports in test comments).',
      'Do NOT modify package.json.',
      '',
      `Subtask: ${task.title}`,
      'Acceptance criteria:',
      ...task.criteria.map((c, idx) => `${idx + 1}. ${c}`),
    ].join('\n');

    const result = await invokeAgy({
      prompt: qaPrompt,
      cwd: state.workspaceDir,
      mode: 'accept-edits',
      timeoutMs: 120_000,
    });

    if (!result.ok) {
      throw new Error(`QA failed writing tests: ${result.stderr || result.responseText}`);
    }

    logger.emit(
      'qa',
      'agent_output',
      {
        action: 'write_tests',
        testFile: testFileName,
        summary: result.responseText.slice(0, 500),
      },
      task.id,
    );

    return {
      tasks: updatedTasks,
      lastRejectionReason: null,
    };
  }

  async function backendImplementNode(state: OfficeGraphState) {
    const task = state.tasks[state.currentTaskIndex];
    const testSnapshot = snapshotTests(state.workspaceDir);

    logger.emit(
      'backend',
      'agent_started',
      {
        action: 'implement',
        taskTitle: task.title,
        attempt: task.retries + 1,
      },
      task.id,
    );

    const feedbackSection = state.lastRejectionReason
      ? [
          '',
          'Previous attempt was REJECTED by QA with this error output:',
          state.lastRejectionReason,
          'Fix the implementation in src/ to pass all tests.',
        ].join('\n')
      : '';

    const backendPrompt = [
      'You are the Backend engineer in a Node.js ESM project.',
      'Implement the production code in the "src/" directory to satisfy the tests in "tests/" and the acceptance criteria.',
      'CRITICAL RULE: You MUST NOT create, edit, or delete any files in "tests/".',
      'Keep all code self-contained using Node.js built-ins (no external npm packages).',
      '',
      `Subtask: ${task.title}`,
      'Acceptance criteria:',
      ...task.criteria.map((c, idx) => `${idx + 1}. ${c}`),
      feedbackSection,
    ].join('\n');

    const result = await invokeAgy({
      prompt: backendPrompt,
      cwd: state.workspaceDir,
      mode: 'accept-edits',
      timeoutMs: 150_000,
    });

    const tamperCheck = verifyAndRestoreTests(state.workspaceDir, testSnapshot);

    logger.emit(
      'backend',
      'agent_output',
      {
        action: 'implement',
        attempt: task.retries + 1,
        tamperedWithTests: tamperCheck.tampered,
        summary: result.responseText.slice(0, 500),
      },
      task.id,
    );

    if (tamperCheck.tampered) {
      return {
        lastTestPassed: false,
        lastTestOutput: `Policy violation: Backend modified QA test files (${tamperCheck.details.join(', ')}). Restored original tests.`,
      };
    }

    if (!result.ok) {
      return {
        lastTestPassed: false,
        lastTestOutput: `Backend agent error: ${result.stderr || result.responseText}`,
      };
    }

    return {
      lastTestPassed: true,
      lastTestOutput: '',
    };
  }

  async function runTestsNode(state: OfficeGraphState) {
    const task = state.tasks[state.currentTaskIndex];

    // If backend already failed policy check or crashed before tests, skip running tests.
    if (!state.lastTestPassed && state.lastTestOutput.length > 0) {
      logger.emit(
        'runner',
        'test_failed',
        {
          exitCode: 1,
          output: state.lastTestOutput.slice(0, 1500),
          attempt: task.retries + 1,
        },
        task.id,
      );
      return {
        lastTestPassed: false,
        lastTestOutput: state.lastTestOutput,
      };
    }

    const res = await execTests(state.workspaceDir);
    const combinedOutput = [res.stdout, res.stderr].filter(Boolean).join('\n').trim();
    const passed = res.exitCode === 0 && !res.timedOut;

    if (passed) {
      const updatedTask: Task = { ...task, status: 'done' };
      const updatedTasks = state.tasks.map((t, i) =>
        i === state.currentTaskIndex ? updatedTask : t,
      );
      if (store) {
        await store.updateTask(updatedTask);
      }
      logger.emit(
        'runner',
        'test_passed',
        {
          exitCode: res.exitCode,
          output: combinedOutput.slice(0, 1500),
          attempt: task.retries + 1,
        },
        task.id,
      );
      return {
        tasks: updatedTasks,
        lastTestPassed: true,
        lastTestOutput: combinedOutput,
        currentTaskIndex: state.currentTaskIndex + 1,
      };
    }

    logger.emit(
      'runner',
      'test_failed',
      {
        exitCode: res.exitCode,
        timedOut: res.timedOut,
        output: combinedOutput.slice(0, 1500),
        attempt: task.retries + 1,
      },
      task.id,
    );

    return {
      lastTestPassed: false,
      lastTestOutput: combinedOutput || 'Tests failed with non-zero exit code.',
    };
  }

  async function qaRejectNode(state: OfficeGraphState) {
    const task = state.tasks[state.currentTaskIndex];
    const nextRetries = task.retries + 1;

    logger.emit(
      'qa',
      'agent_started',
      {
        action: 'review_failure',
        taskTitle: task.title,
        retries: task.retries,
      },
      task.id,
    );

    if (task.retries >= MAX_RETRIES) {
      const updatedTask: Task = { ...task, status: 'needs_boss' };
      const updatedTasks = state.tasks.map((t, i) =>
        i === state.currentTaskIndex ? updatedTask : t,
      );
      if (store) {
        await store.updateTask(updatedTask);
      }
      logger.emit(
        'qa',
        'escalated',
        {
          reason: `Task still failing after ${MAX_RETRIES} retries.`,
          errorOutput: state.lastTestOutput.slice(0, 1500),
        },
        task.id,
      );
      return {
        tasks: updatedTasks,
        runStatus: 'needs_boss' as const,
        lastRejectionReason: state.lastTestOutput,
      };
    }

    const updatedTask: Task = {
      ...task,
      status: 'rejected',
      retries: nextRetries,
    };
    const updatedTasks = state.tasks.map((t, i) =>
      i === state.currentTaskIndex ? updatedTask : t,
    );
    if (store) {
      await store.updateTask(updatedTask);
    }

    logger.emit(
      'qa',
      'agent_output',
      {
        action: 'reject',
        retryNumber: nextRetries,
        maxRetries: MAX_RETRIES,
        errorOutput: state.lastTestOutput.slice(0, 1500),
      },
      task.id,
    );

    return {
      tasks: updatedTasks,
      lastRejectionReason: state.lastTestOutput,
    };
  }

  function routeAfterTests(state: OfficeGraphState): string {
    if (state.lastTestPassed) {
      if (state.currentTaskIndex < state.tasks.length) {
        return 'qa_write_tests';
      }
      return END;
    }
    return 'qa_reject';
  }

  function routeAfterReject(state: OfficeGraphState): string {
    if (state.runStatus === 'needs_boss') {
      return END;
    }
    return 'backend_implement';
  }

  const graph = new StateGraph(OfficeState)
    .addNode('manager', managerNode)
    .addNode('qa_write_tests', qaWriteTestsNode)
    .addNode('backend_implement', backendImplementNode)
    .addNode('run_tests', runTestsNode)
    .addNode('qa_reject', qaRejectNode)
    .addEdge(START, 'manager')
    .addEdge('manager', 'qa_write_tests')
    .addEdge('qa_write_tests', 'backend_implement')
    .addEdge('backend_implement', 'run_tests')
    .addConditionalEdges('run_tests', routeAfterTests, {
      qa_write_tests: 'qa_write_tests',
      qa_reject: 'qa_reject',
      [END]: END,
    })
    .addConditionalEdges('qa_reject', routeAfterReject, {
      backend_implement: 'backend_implement',
      [END]: END,
    });

  return graph.compile();
}
