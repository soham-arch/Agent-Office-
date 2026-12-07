import { randomUUID } from 'node:crypto';
import { appendFileSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import type { AgentOfficeEvent, AgentRole, EventType } from '../../shared/types.js';
import { redactValue } from './redact.js';

export class EventLogger {
  private seq = 0;
  private readonly events: AgentOfficeEvent[] = [];

  constructor(
    private readonly runId: string,
    private readonly logFilePath: string,
    private readonly extraPathsToRedact: string[] = [],
  ) {
    mkdirSync(dirname(logFilePath), { recursive: true });
  }

  emit(
    agent: AgentRole,
    type: EventType,
    payload: Record<string, unknown> = {},
    taskId: string | null = null,
  ): AgentOfficeEvent {
    this.seq += 1;
    const redactedPayload = redactValue(
      payload,
      this.extraPathsToRedact,
    ) as Record<string, unknown>;

    const event: AgentOfficeEvent = {
      id: randomUUID(),
      run_id: this.runId,
      task_id: taskId,
      seq: this.seq,
      agent,
      type,
      payload: redactedPayload,
      created_at: new Date().toISOString(),
    };

    this.events.push(event);
    const line = JSON.stringify(event);
    appendFileSync(this.logFilePath, `${line}\n`, 'utf8');
    console.log(line);
    return event;
  }

  getAll(): readonly AgentOfficeEvent[] {
    return this.events;
  }
}
