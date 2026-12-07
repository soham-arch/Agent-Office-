import { spawn } from 'node:child_process';
import { tmpdir } from 'node:os';

export interface AgyOptions {
  prompt: string;
  cwd: string;
  mode?: 'accept-edits' | 'auto' | 'plan';
  timeoutMs?: number;
  jsonSchema?: Record<string, unknown>;
}

export interface AgyEnvelope {
  conversation_id?: string;
  status?: string;
  response?: string;
  duration_seconds?: number;
  num_turns?: number;
}

export interface AgyResult {
  ok: boolean;
  responseText: string;
  exitCode: number;
  timedOut: boolean;
  durationSeconds?: number;
  stderr: string;
}

const SAFE_ENV_KEYS = [
  'PATH',
  'Path',
  'SystemRoot',
  'SYSTEMROOT',
  'TEMP',
  'TMP',
  'USERPROFILE',
  'APPDATA',
  'LOCALAPPDATA',
  'HOME',
  'COMSPEC',
  'PATHEXT',
  'OS',
  'windir',
];

function buildSanitizedEnv(): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {};
  for (const key of SAFE_ENV_KEYS) {
    if (process.env[key] !== undefined) {
      env[key] = process.env[key];
    }
  }
  if (!env.TEMP) env.TEMP = tmpdir();
  if (!env.TMP) env.TMP = tmpdir();
  return env;
}

export function runAgyPrompt(options: AgyOptions): Promise<AgyResult> {
  const timeoutMs = options.timeoutMs ?? 120_000;
  const timeoutSec = Math.max(10, Math.ceil(timeoutMs / 1000));
  const mode = options.mode ?? 'accept-edits';

  const args: string[] = [
    '-p',
    options.prompt,
    '--output-format',
    'json',
    '--disable-slash-commands',
    '--mode',
    mode,
    '--dangerously-skip-permissions',
    '--print-timeout',
    `${timeoutSec}s`,
  ];

  if (options.jsonSchema) {
    args.push('--json-schema', JSON.stringify(options.jsonSchema));
  }

  return new Promise((resolve) => {
    const child = spawn('agy', args, {
      cwd: options.cwd,
      env: buildSanitizedEnv(),
      shell: false,
      stdio: ['ignore', 'pipe', 'pipe'],
    });

    let stdout = '';
    let stderr = '';
    let timedOut = false;

    child.stdout.on('data', (chunk: Buffer) => {
      stdout += chunk.toString('utf8');
    });
    child.stderr.on('data', (chunk: Buffer) => {
      stderr += chunk.toString('utf8');
    });

    const killTimer = setTimeout(() => {
      timedOut = true;
      child.kill('SIGKILL');
    }, timeoutMs + 10_000);

    child.on('close', (code) => {
      clearTimeout(killTimer);
      const exitCode = code ?? 1;

      if (timedOut) {
        resolve({
          ok: false,
          responseText: '',
          exitCode,
          timedOut: true,
          stderr: stderr || 'Agent process timed out.',
        });
        return;
      }

      try {
        const parsed = JSON.parse(stdout.trim()) as AgyEnvelope;
        const ok = exitCode === 0 && parsed.status === 'SUCCESS';
        resolve({
          ok,
          responseText: parsed.response ?? '',
          exitCode,
          timedOut: false,
          durationSeconds: parsed.duration_seconds,
          stderr,
        });
      } catch {
        resolve({
          ok: exitCode === 0 && stdout.trim().length > 0,
          responseText: stdout.trim(),
          exitCode,
          timedOut: false,
          stderr,
        });
      }
    });

    child.on('error', (err) => {
      clearTimeout(killTimer);
      resolve({
        ok: false,
        responseText: '',
        exitCode: 1,
        timedOut: false,
        stderr: `${stderr}\n${err.message}`.trim(),
      });
    });
  });
}

export function extractJsonFromText<T>(text: string): T {
  const trimmed = text.trim();
  const fenceMatch = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenceMatch ? fenceMatch[1].trim() : trimmed;
  return JSON.parse(candidate) as T;
}
