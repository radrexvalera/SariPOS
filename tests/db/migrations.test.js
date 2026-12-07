import { describe, expect, it } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

const DIR = join(import.meta.dirname, '..', '..', 'supabase', 'migrations');

describe('migrations', () => {
  // Supabase (pg_safeupdate) rejects UPDATE and DELETE without WHERE for API
  // requests, including inside functions. PGlite does not, so check the text.
  it('never update or delete without a WHERE clause', () => {
    const bad = [];
    for (const f of readdirSync(DIR).filter((x) => x.endsWith('.sql'))) {
      const sql = readFileSync(join(DIR, f), 'utf8').replace(/--[^\n]*/g, '');
      for (const m of sql.matchAll(/\b(update|delete\s+from)\s+public\.\w+[^;]*;/gi)) {
        if (!/\bwhere\b/i.test(m[0])) bad.push(`${f}: ${m[0].slice(0, 80)}`);
      }
    }
    expect(bad).toEqual([]);
  });
});
