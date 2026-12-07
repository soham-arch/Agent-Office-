const SECRET_PATTERNS: RegExp[] = [
  /Bearer\s+[A-Za-z0-9\-._~+/]+=*/gi,
  /\b(sk|pk|rk|sb|ghp|gho|github_pat)_[A-Za-z0-9_\-]{12,}\b/g,
  /\beyJ[A-Za-z0-9\-_]+\.[A-Za-z0-9\-_]+\.[A-Za-z0-9\-_]+\b/g,
  /(api[_-]?key|secret|token|password|service[_-]?role[_-]?key)\s*[:=]\s*["']?[^\s"']{6,}["']?/gi,
];

const LOCAL_PATH_PATTERNS: RegExp[] = [
  /[A-Za-z]:\\(?:Users|Windows|Program Files|AI Projects|Temp|tmp|AppData)[^\s"',;)}\]]*/gi,
  /\/(?:Users|home|tmp|var|private|etc)\/[^\s"',;)}\]]*/g,
];

export function redactText(input: string, extraPaths: string[] = []): string {
  let result = input;

  for (const p of extraPaths) {
    if (!p) continue;
    const normalized = p.replace(/\\/g, '/');
    result = result.split(p).join('[WORKSPACE]');
    result = result.split(normalized).join('[WORKSPACE]');
  }

  for (const pattern of LOCAL_PATH_PATTERNS) {
    result = result.replace(pattern, '[REDACTED_PATH]');
  }

  for (const pattern of SECRET_PATTERNS) {
    result = result.replace(pattern, '[REDACTED_SECRET]');
  }

  return result;
}

export function redactValue(value: unknown, extraPaths: string[] = []): unknown {
  if (typeof value === 'string') {
    return redactText(value, extraPaths);
  }
  if (Array.isArray(value)) {
    return value.map((item) => redactValue(item, extraPaths));
  }
  if (value !== null && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value)) {
      out[k] = redactValue(v, extraPaths);
    }
    return out;
  }
  return value;
}
