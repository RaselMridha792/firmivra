import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

// Audit Log Review 3, AL-R13 (and AL-R12: nothing removes an entry before the retention period
// ends): no code of the API changes, removes or empties an audit entry, and the audit log's
// routes only read. This reads the API's own source, so a new path that would change history
// fails here. The database refuses such a write anyway (the app's role has SELECT and INSERT
// only; e2e/audit-log-integrity proves it as that role); this keeps the code from trying.

const SRC = fileURLToPath(new URL('../../src/', import.meta.url));

function sources(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return sources(path);
    return path.endsWith('.ts') && !/\.(test|spec)\.ts$/.test(path) ? [path] : [];
  });
}
const FILES = sources(SRC).map((path) => ({
  file: relative(SRC, path).replaceAll('\\', '/'),
  text: readFileSync(path, 'utf8'),
}));
const where = (pattern: RegExp) =>
  FILES.filter((f) => pattern.test(f.text))
    .map((f) => f.file)
    .sort();

describe('no code changes or removes an audit entry (AL-R12, AL-R13)', () => {
  it('never updates, upserts or deletes through the Prisma client', () => {
    expect(where(/\.auditLog\s*\.\s*(update|updateMany|upsert|delete|deleteMany)\s*\(/)).toEqual(
      [],
    );
  });

  it('never updates, deletes or empties audit_logs in SQL', () => {
    expect(where(/UPDATE\s+(public\.)?"?audit_logs"?\s/i)).toEqual([]);
    expect(where(/DELETE\s+FROM\s+(public\.)?"?audit_logs\b/i)).toEqual([]);
    expect(where(/TRUNCATE\b[^;`'"]*\baudit_logs\b/i)).toEqual([]);
  });

  it('the audit log routes only read', () => {
    const controllers = FILES.filter((f) =>
      /@Controller\(\s*'[^']*audit-log[^']*'\s*\)/.test(f.text),
    );
    expect(controllers.map((f) => f.file)).toEqual(['audit-viewer/audit-log.controller.ts']);
    const text = controllers[0]!.text;
    const handlers = [...text.matchAll(/@(Get|Post|Put|Patch|Delete|All)\(/g)].map((m) => m[1]);
    expect(handlers.length).toBeGreaterThan(0);
    expect(new Set(handlers)).toEqual(new Set(['Get']));
  });
});
