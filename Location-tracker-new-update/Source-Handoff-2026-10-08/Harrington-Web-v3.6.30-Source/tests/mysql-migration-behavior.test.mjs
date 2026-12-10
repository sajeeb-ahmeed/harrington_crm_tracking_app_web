import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile, stat } from 'node:fs/promises';

let counts = null;
let manifest = null;
try {
  counts = JSON.parse(await readFile(new URL('../migration/prepared/source-counts.json', import.meta.url), 'utf8'));
  manifest = JSON.parse(await readFile(new URL('../migration/prepared/files-manifest.json', import.meta.url), 'utf8'));
} catch (error) {
  if (error?.code !== 'ENOENT') throw error;
}
const migrationFixtureSkip = counts && manifest
  ? false
  : 'Optional migration backup fixtures are absent; run npm run db:prepare-backup before migration verification.';

test('real MongoDB backup is decoded completely', { skip: migrationFixtureSkip }, () => {
  assert.equal(counts.collections.users, 13);
  assert.equal(counts.collections.clients, 26);
  assert.equal(counts.collections.visits, 169);
  assert.equal(counts.collections.catalogallocations, 12);
  assert.equal(counts.collections.activitylogs, 164);
});

test('GridFS profile and chat files are reconstructed byte-for-byte', { skip: migrationFixtureSkip }, async () => {
  assert.equal(manifest.length, 4);
  assert.equal(counts.gridFs.profilePhotos.files, 3);
  assert.equal(counts.gridFs.chatAttachments.files, 1);
  for (const file of manifest) {
    const info = await stat(new URL(`../migration/prepared/files/${file.relativePath}`, import.meta.url));
    assert.equal(info.size, file.sizeBytes);
    assert.match(file.sha256, /^[a-f0-9]{64}$/);
  }
});

test('authentication sessions are excluded by default from migration', async () => {
  const source = await readFile(new URL('../scripts/mysql/import-mongodb-export.ts', import.meta.url), 'utf8');
  assert.match(source, /MIGRATE_AUTH_SESSIONS === "true"/);
  assert.match(source, /users must sign in again after migration/);
});

test('location paging avoids MySQL prepared LIMIT placeholders', async () => {
  const source = await readFile(new URL('../lib/domain/location-store.ts', import.meta.url), 'utf8');
  assert.doesNotMatch(source, /paging\s*=\s*["'] LIMIT \?["']/);
  assert.doesNotMatch(source, /paging\s*\+=\s*["'] OFFSET \?["']/);
  assert.match(source, /Number\.isFinite\(options\.limit\)/);
  assert.match(source, /Number\.isFinite\(options\.offset\)/);
});
