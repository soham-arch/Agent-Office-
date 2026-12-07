import assert from 'node:assert/strict';
import { createSupabaseStoreFromEnv } from './db.js';

async function main() {
  const runId = process.argv[2]?.trim();
  if (!runId) {
    console.error('Usage: npm run verify:db -- <run-uuid>');
    process.exit(1);
  }

  const store = createSupabaseStoreFromEnv();
  if (!store) {
    console.error(
      'Supabase is not configured. Copy runner/.env.example to runner/.env and set SUPABASE_URL + SUPABASE_SERVICE_ROLE_KEY.',
    );
    process.exit(1);
  }

  const bundle = await store.fetchRunBundle(runId);
  assert.ok(bundle.rebuilt.run, 'Could not rebuild run from events');
  assert.equal(bundle.rebuilt.run.id, bundle.run.id);
  assert.equal(bundle.rebuilt.run.status, bundle.run.status);
  assert.equal(bundle.rebuilt.tasks.length, bundle.tasks.length);

  for (const dbTask of bundle.tasks) {
    const rebuiltTask = bundle.rebuilt.tasks.find((t) => t.id === dbTask.id);
    assert.ok(rebuiltTask, `Missing rebuilt task ${dbTask.id}`);
    assert.equal(rebuiltTask.status, dbTask.status);
    assert.equal(rebuiltTask.retries, dbTask.retries);
  }

  console.log(
    `PASS: Verified run ${runId} (${bundle.events.length} events, ${bundle.tasks.length} tasks) rebuilt identically from Supabase.`,
  );
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
