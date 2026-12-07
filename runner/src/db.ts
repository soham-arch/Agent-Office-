import 'dotenv/config';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import type {
  AgentOfficeEvent,
  Run,
  RunStatus,
  Task,
} from '../../shared/types.js';
import { rebuildRunFromEvents, type RebuiltRun } from '../../shared/rebuild.js';

export interface RunBundle {
  run: Run;
  tasks: Task[];
  events: AgentOfficeEvent[];
  rebuilt: RebuiltRun;
}

export class SupabaseRunStore {
  constructor(private readonly client: SupabaseClient) {}

  async createRun(run: Run): Promise<void> {
    const { error } = await this.client.from('runs').upsert(run, {
      onConflict: 'id',
    });
    if (error) {
      throw new Error(`Failed to persist run ${run.id}: ${error.message}`);
    }
  }

  async updateRunStatus(runId: string, status: RunStatus): Promise<void> {
    const { error } = await this.client
      .from('runs')
      .update({ status })
      .eq('id', runId);
    if (error) {
      throw new Error(`Failed to update run ${runId} status: ${error.message}`);
    }
  }

  async upsertTasks(tasks: Task[]): Promise<void> {
    if (tasks.length === 0) return;
    const { error } = await this.client.from('tasks').upsert(tasks, {
      onConflict: 'id',
    });
    if (error) {
      throw new Error(`Failed to persist tasks: ${error.message}`);
    }
  }

  async updateTask(task: Task): Promise<void> {
    const { error } = await this.client
      .from('tasks')
      .update({ status: task.status, retries: task.retries })
      .eq('id', task.id);
    if (error) {
      throw new Error(`Failed to update task ${task.id}: ${error.message}`);
    }
  }

  async insertEvent(event: AgentOfficeEvent): Promise<void> {
    const { error } = await this.client.from('events').insert(event);
    if (error) {
      throw new Error(
        `Failed to persist event seq=${event.seq} (${event.type}): ${error.message}`,
      );
    }
  }

  async fetchRunBundle(runId: string): Promise<RunBundle> {
    const [runRes, tasksRes, eventsRes] = await Promise.all([
      this.client.from('runs').select('*').eq('id', runId).single(),
      this.client.from('tasks').select('*').eq('run_id', runId),
      this.client
        .from('events')
        .select('*')
        .eq('run_id', runId)
        .order('seq', { ascending: true }),
    ]);

    if (runRes.error) {
      throw new Error(`Failed to fetch run ${runId}: ${runRes.error.message}`);
    }
    if (tasksRes.error) {
      throw new Error(`Failed to fetch tasks for ${runId}: ${tasksRes.error.message}`);
    }
    if (eventsRes.error) {
      throw new Error(`Failed to fetch events for ${runId}: ${eventsRes.error.message}`);
    }

    const run = runRes.data as Run;
    const tasks = (tasksRes.data ?? []) as Task[];
    const events = (eventsRes.data ?? []) as AgentOfficeEvent[];
    const rebuilt = rebuildRunFromEvents(events);
    if (rebuilt.run) {
      rebuilt.run.published = run.published;
    }

    return { run, tasks, events, rebuilt };
  }
}

export function createSupabaseStoreFromEnv(): SupabaseRunStore | null {
  const url = process.env.SUPABASE_URL?.trim();
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();

  if (!url && !serviceKey) {
    return null;
  }
  if (!url || !serviceKey) {
    throw new Error(
      'Both SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY must be set in runner/.env.',
    );
  }

  const client = createClient(url, serviceKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  return new SupabaseRunStore(client);
}
