import { createHash } from 'node:crypto';
import {
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { spawn } from 'node:child_process';

export interface TestSnapshot {
  files: Map<string, Buffer>;
}

export interface CommandResult {
  exitCode: number;
  stdout: string;
  stderr: string;
  timedOut: boolean;
}

export function createThrowawayWorkspace(runId: string): string {
  const workspaceDir = join(tmpdir(), 'agent-office-runs', runId);
  mkdirSync(join(workspaceDir, 'src'), { recursive: true });
  mkdirSync(join(workspaceDir, 'tests'), { recursive: true });

  const pkg = {
    name: `run-${runId.slice(0, 8)}`,
    version: '1.0.0',
    private: true,
    type: 'module',
    scripts: {
      test: 'node --test tests/*.test.mjs',
    },
  };
  writeFileSync(
    join(workspaceDir, 'package.json'),
    JSON.stringify(pkg, null, 2) + '\n',
    'utf8',
  );

  return workspaceDir;
}

export function cleanupWorkspace(workspaceDir: string): void {
  rmSync(workspaceDir, { recursive: true, force: true });
}

function listFilesRecursive(dir: string): string[] {
  const entries = readdirSync(dir, { withFileTypes: true });
  const files: string[] = [];
  for (const entry of entries) {
    if (entry.name === 'node_modules' || entry.name === '.git') continue;
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      files.push(...listFilesRecursive(full));
    } else if (entry.isFile() && statSync(full).isFile()) {
      files.push(full);
    }
  }
  return files;
}

export function snapshotTests(workspaceDir: string): TestSnapshot {
  const testsDir = join(workspaceDir, 'tests');
  const files = new Map<string, Buffer>();
  for (const fullPath of listFilesRecursive(testsDir)) {
    const rel = relative(workspaceDir, fullPath).replace(/\\/g, '/');
    files.set(rel, readFileSync(fullPath));
  }
  return { files };
}

export function verifyAndRestoreTests(
  workspaceDir: string,
  snapshot: TestSnapshot,
): { tampered: boolean; details: string[] } {
  const current = snapshotTests(workspaceDir);
  const details: string[] = [];

  for (const [relPath, originalBuf] of snapshot.files.entries()) {
    const curBuf = current.files.get(relPath);
    if (!curBuf) {
      details.push(`Deleted test file: ${relPath}`);
      const fullPath = join(workspaceDir, relPath);
      mkdirSync(join(fullPath, '..'), { recursive: true });
      writeFileSync(fullPath, originalBuf);
    } else {
      const origHash = createHash('sha256').update(originalBuf).digest('hex');
      const curHash = createHash('sha256').update(curBuf).digest('hex');
      if (origHash !== curHash) {
        details.push(`Modified test file: ${relPath}`);
        writeFileSync(join(workspaceDir, relPath), originalBuf);
      }
    }
  }

  for (const relPath of current.files.keys()) {
    if (!snapshot.files.has(relPath)) {
      details.push(`Unauthorized new test file: ${relPath}`);
      rmSync(join(workspaceDir, relPath), { force: true });
    }
  }

  return { tampered: details.length > 0, details };
}

export function runTestsInWorkspace(
  workspaceDir: string,
  timeoutMs = 30_000,
): Promise<CommandResult> {
  return new Promise((resolve) => {
    const testsDir = join(workspaceDir, 'tests');
    const testFiles = listFilesRecursive(testsDir).filter((f) =>
      f.endsWith('.test.mjs') || f.endsWith('.test.js'),
    );

    if (testFiles.length === 0) {
      resolve({
        exitCode: 1,
        stdout: '',
        stderr: 'No test files found in tests/ directory.',
        timedOut: false,
      });
      return;
    }

    const child = spawn(process.execPath, ['--test', ...testFiles], {
      cwd: workspaceDir,
      env: {
        PATH: process.env.PATH ?? '',
        SystemRoot: process.env.SystemRoot ?? 'C:\\Windows',
        TEMP: process.env.TEMP ?? tmpdir(),
        TMP: process.env.TMP ?? tmpdir(),
      },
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

    const timer = setTimeout(() => {
      timedOut = true;
      child.kill('SIGKILL');
    }, timeoutMs);

    child.on('close', (code) => {
      clearTimeout(timer);
      resolve({
        exitCode: code ?? 1,
        stdout,
        stderr,
        timedOut,
      });
    });

    child.on('error', (err) => {
      clearTimeout(timer);
      resolve({
        exitCode: 1,
        stdout,
        stderr: `${stderr}\n${err.message}`.trim(),
        timedOut,
      });
    });
  });
}
