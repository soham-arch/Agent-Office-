import type {
  AgentOfficeEvent,
  Run,
  RunStatus,
  Task,
} from './types.js';

export interface RebuiltRun {
  run: Run | null;
  tasks: Task[];
  events: AgentOfficeEvent[];
}

export function rebuildRunFromEvents(
  rawEvents: readonly AgentOfficeEvent[],
): RebuiltRun {
  const events = [...rawEvents].sort((a, b) => a.seq - b.seq);
  let run: Run | null = null;
  const taskMap = new Map<string, Task>();

  for (const event of events) {
    const payload = event.payload ?? {};

    switch (event.type) {
      case 'run_started': {
        run = {
          id: event.run_id,
          prompt: typeof payload.prompt === 'string' ? payload.prompt : '',
          status: 'running',
          published: false,
          created_at: event.created_at,
        };
        break;
      }

      case 'task_created': {
        if (!event.task_id) break;
        const criteria = Array.isArray(payload.criteria)
          ? payload.criteria.filter((c): c is string => typeof c === 'string')
          : [];
        taskMap.set(event.task_id, {
          id: event.task_id,
          run_id: event.run_id,
          title: typeof payload.title === 'string' ? payload.title : 'Untitled task',
          criteria,
          status: 'todo',
          retries: 0,
        });
        break;
      }

      case 'agent_started': {
        if (!event.task_id) break;
        const task = taskMap.get(event.task_id);
        if (!task) break;
        const action = payload.action;
        if (action === 'write_tests' || action === 'implement') {
          task.status = 'doing';
        }
        break;
      }

      case 'agent_output': {
        if (!event.task_id) break;
        const task = taskMap.get(event.task_id);
        if (!task) break;
        if (payload.action === 'reject') {
          task.status = 'rejected';
          if (typeof payload.retryNumber === 'number') {
            task.retries = payload.retryNumber;
          } else {
            task.retries += 1;
          }
        }
        break;
      }

      case 'test_passed': {
        if (!event.task_id) break;
        const task = taskMap.get(event.task_id);
        if (task) {
          task.status = 'done';
        }
        break;
      }

      case 'escalated': {
        if (!event.task_id) break;
        const task = taskMap.get(event.task_id);
        if (task) {
          task.status = 'needs_boss';
        }
        break;
      }

      case 'run_finished': {
        if (!run) break;
        const status = payload.status;
        if (
          status === 'completed' ||
          status === 'needs_boss' ||
          status === 'failed' ||
          status === 'running'
        ) {
          run.status = status as RunStatus;
        }
        break;
      }

      case 'test_failed':
        break;
    }
  }

  return {
    run,
    tasks: Array.from(taskMap.values()),
    events,
  };
}
