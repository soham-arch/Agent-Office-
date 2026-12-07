export type AgentRole = 'manager' | 'qa' | 'backend' | 'runner';

export type TaskStatus = 'todo' | 'doing' | 'rejected' | 'needs_boss' | 'done';

export type RunStatus = 'running' | 'completed' | 'needs_boss' | 'failed';

export type EventType =
  | 'run_started'
  | 'task_created'
  | 'agent_started'
  | 'agent_output'
  | 'test_passed'
  | 'test_failed'
  | 'escalated'
  | 'run_finished';

export interface Run {
  id: string;
  prompt: string;
  status: RunStatus;
  published: boolean;
  created_at: string;
}

export interface Task {
  id: string;
  run_id: string;
  title: string;
  criteria: string[];
  status: TaskStatus;
  retries: number;
}

export interface AgentOfficeEvent {
  id: string;
  run_id: string;
  task_id: string | null;
  seq: number;
  agent: AgentRole;
  type: EventType;
  payload: Record<string, unknown>;
  created_at: string;
}
