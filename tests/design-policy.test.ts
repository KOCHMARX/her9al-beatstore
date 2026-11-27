import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';

const globalsCss = readFileSync(join(process.cwd(), 'app', 'globals.css'), 'utf8');

test('waveform status uses an existing original design token', () => {
  assert.equal(globalsCss.includes('#8c8c96'), false);
  assert.equal(
    globalsCss.includes('.audio-waveform .waveform-status{font-size:12px;color:#8d8d95;letter-spacing:.02em}'),
    true,
  );
});

test('every storage bucket has a draft policy and private buckets have explicit deny probes', () => {
  const sql = readFileSync(join(process.cwd(), 'supabase', 'v14_g12_storage_policies.sql'), 'utf8');
  const doc = readFileSync(join(process.cwd(), 'docs', 'her9al-impl', 'storage-policy.md'), 'utf8');
  for (const bucket of ['beat-covers', 'beat-previews', 'beat-masters', 'profile-avatars', 'release-art', 'release-audio']) {
    assert.match(sql, new RegExp(`bucket_id\\s*=\\s*'${bucket}'`), `missing policy for ${bucket}`);
    assert.match(doc, new RegExp(`\\b${bucket}\\b`), `missing policy matrix row for ${bucket}`);
  }
  assert.match(sql, /create policy[^\n]*her9al deny anon authenticated beat-masters[\s\S]*using \([^)]*false\)/i);
  assert.match(sql, /create policy[^\n]*her9al deny anon authenticated release-audio[\s\S]*using \([^)]*false\)/i);
  assert.match(sql, /as restrictive/);
  assert.match(doc, /expect 0 rows/i);
  assert.match(doc, /NOT APPLIED|NOT VERIFIED/);
  assert.equal(sql.includes('update storage.buckets'), false);
});
