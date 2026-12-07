// Runs the real Supabase migrations against an in-process Postgres (PGlite),
// with a minimal stand-in for the parts of Supabase the schema depends on.
// (Same approach as the IhawPOS project.)
import { PGlite } from '@electric-sql/pglite';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

const ROOT = join(import.meta.dirname, '..', '..', 'supabase');

const SUPABASE_STUB = `
  create role anon nologin;
  create role authenticated nologin;
  create role service_role nologin bypassrls;
  create schema auth;
  grant usage on schema auth to anon, authenticated, service_role;
  create table auth.users (
    id uuid primary key,
    email text,
    is_anonymous boolean not null default false,
    email_confirmed_at timestamptz,
    raw_user_meta_data jsonb default '{}'::jsonb,
    created_at timestamptz not null default clock_timestamp()
  );
  create function auth.uid() returns uuid language sql stable as $$
    select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid
  $$;
  grant usage on schema public to anon, authenticated, service_role;
  alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
  alter default privileges in schema public grant all on functions to anon, authenticated, service_role;
  alter default privileges in schema public grant all on sequences to anon, authenticated, service_role;
`;

export async function createDb() {
  const db = new PGlite();
  await db.exec(SUPABASE_STUB);
  const files = readdirSync(join(ROOT, 'migrations')).filter((f) => f.endsWith('.sql')).sort();
  for (const f of files) {
    try {
      await db.exec(readFileSync(join(ROOT, 'migrations', f), 'utf8'));
    } catch (err) {
      throw new Error(`Migration ${f} failed: ${err.message}`, { cause: err });
    }
  }
  return db;
}

let n = 0;
export const uid = () => `00000000-0000-4000-8000-${String(++n).padStart(12, '0')}`;

/** Creates an auth user. email null = anonymous (a device). */
export async function createUser(db, email = null, { confirmed = true } = {}) {
  const id = uid();
  await db.query('insert into auth.users (id, email, is_anonymous, email_confirmed_at) values ($1, $2, $3, $4)',
    [id, email, !email, email && confirmed ? new Date().toISOString() : null]);
  return id;
}

/** Runs fn as a signed-in user (role authenticated). Rolled back if fn throws. */
export async function as(db, userId, fn) {
  return db.transaction(async (tx) => {
    await tx.exec(`set local role ${userId ? 'authenticated' : 'anon'}`);
    await tx.query(`select set_config('request.jwt.claim.sub', $1, true)`, [userId ?? '']);
    return fn(tx);
  });
}

/** Calls an RPC: rpc(tx, 'create_sale', [payload]) -> parsed result. */
export async function rpc(tx, fn, args = []) {
  const params = args.map((a) => (a !== null && typeof a === 'object' ? JSON.stringify(a) : a));
  const placeholders = params.map((_, i) => `$${i + 1}`).join(', ');
  const res = await tx.query(`select public.${fn}(${placeholders}) as r`, params);
  return res.rows[0].r;
}

export async function rows(tx, sql, params = []) {
  return (await tx.query(sql, params)).rows;
}
