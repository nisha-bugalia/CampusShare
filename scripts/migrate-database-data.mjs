/**
 * One-time Method A database migration script (no pg_dump or DB password required):
 * Copies auth.users (preserving UUIDs) and all public.* tables from the OLD
 * Supabase project to the NEW Supabase project using service_role keys.
 *
 * Prerequisites:
 *   1. Schema migrations must already be applied on the NEW project (`npx supabase db push`).
 *   2. Set env vars in PowerShell:
 *        $env:OLD_SUPABASE_URL="https://<old-ref>.supabase.co"
 *        $env:OLD_SUPABASE_SERVICE_KEY="<old-service-role-key>"
 *        $env:NEW_SUPABASE_URL="https://<new-ref>.supabase.co"
 *        $env:NEW_SUPABASE_SERVICE_KEY="<new-service-role-key>"
 *   3. Run:
 *        node scripts/migrate-database-data.mjs
 */

import { createClient } from '@supabase/supabase-js';

const OLD_URL = process.env.OLD_SUPABASE_URL;
const OLD_KEY = process.env.OLD_SUPABASE_SERVICE_KEY;
const NEW_URL = process.env.NEW_SUPABASE_URL;
const NEW_KEY = process.env.NEW_SUPABASE_SERVICE_KEY;

if (!OLD_URL || !OLD_KEY || !NEW_URL || !NEW_KEY) {
  console.error(
    'Missing env vars. Set OLD_SUPABASE_URL, OLD_SUPABASE_SERVICE_KEY, NEW_SUPABASE_URL, NEW_SUPABASE_SERVICE_KEY.'
  );
  process.exit(1);
}

const oldAdmin = createClient(OLD_URL, OLD_KEY, { auth: { persistSession: false } });
const newAdmin = createClient(NEW_URL, NEW_KEY, { auth: { persistSession: false } });

const PAGE_SIZE = 500;
const UPSERT_CHUNK = 200;

async function migrateAuthUsers() {
  console.log('\n[auth.users] Fetching users from OLD project...');
  let page = 1;
  let total = 0;
  let created = 0;
  let skipped = 0;
  let failed = 0;

  while (true) {
    const { data, error } = await oldAdmin.auth.admin.listUsers({
      page,
      perPage: 1000,
    });
    if (error) {
      throw new Error(`Failed to list auth.users (page ${page}): ${error.message}`);
    }

    const users = data?.users ?? [];
    if (users.length === 0) break;

    for (const u of users) {
      total += 1;
      const { error: createErr } = await newAdmin.auth.admin.createUser({
        id: u.id,
        email: u.email,
        phone: u.phone || undefined,
        email_confirm: Boolean(u.email_confirmed_at),
        phone_confirm: Boolean(u.phone_confirmed_at),
        user_metadata: u.user_metadata ?? {},
        app_metadata: u.app_metadata ?? {},
      });

      if (!createErr) {
        created += 1;
      } else if (
        createErr.message.toLowerCase().includes('already') ||
        createErr.message.toLowerCase().includes('exists') ||
        createErr.status === 422
      ) {
        skipped += 1;
      } else {
        failed += 1;
        console.warn(`  ✗ auth.users ${u.id} (${u.email}): ${createErr.message}`);
      }
    }

    if (users.length < 1000) break;
    page += 1;
  }

  console.log(
    `[auth.users] Done: total=${total}, created=${created}, already_existed=${skipped}, failed=${failed}`
  );
}

async function fetchAllRows(table, orderColumn = 'created_at') {
  const all = [];
  let from = 0;

  while (true) {
    let query = oldAdmin.from(table).select('*').range(from, from + PAGE_SIZE - 1);
    if (orderColumn) {
      query = query.order(orderColumn, { ascending: true });
    }

    const { data, error } = await query;
    if (error) {
      // Fallback without ordering if table has no created_at column
      if (orderColumn && error.message.includes(orderColumn)) {
        return fetchAllRows(table, null);
      }
      throw new Error(`Failed reading ${table}: ${error.message}`);
    }

    const rows = data ?? [];
    all.push(...rows);
    if (rows.length < PAGE_SIZE) break;
    from += PAGE_SIZE;
  }

  return all;
}

async function migrateTable(table, onConflict, orderColumn = 'created_at') {
  const rows = await fetchAllRows(table, orderColumn);
  if (rows.length === 0) {
    console.log(`[${table}] 0 rows (skipped)`);
    return;
  }

  let written = 0;
  for (let i = 0; i < rows.length; i += UPSERT_CHUNK) {
    const chunk = rows.slice(i, i + UPSERT_CHUNK);
    const { error } = await newAdmin.from(table).upsert(chunk, { onConflict });
    if (error) {
      throw new Error(`Failed upserting into ${table} (offset ${i}): ${error.message}`);
    }
    written += chunk.length;
  }

  console.log(`[${table}] Migrated ${written} rows`);
}

await migrateAuthUsers();

// Order matters for foreign-key constraints:
await migrateTable('profiles', 'id', 'created_at');
await migrateTable('listings', 'id', 'created_at');
await migrateTable('requests', 'id', 'created_at');
await migrateTable('conversations', 'id', 'created_at');
await migrateTable('conversation_members', 'conversation_id,user_id', 'joined_at');
await migrateTable('messages', 'id', 'created_at');
await migrateTable('push_tokens', 'id', 'created_at');
await migrateTable('blocks', 'id', 'created_at');
await migrateTable('reports', 'id', 'created_at');
await migrateTable('notification_preferences', 'user_id', 'updated_at');
await migrateTable('feedback', 'id', 'created_at');

console.log('\n✅ Database migration completed successfully.');
