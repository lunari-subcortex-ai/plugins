import assert from 'node:assert/strict'
import { chmod, mkdtemp, readdir, rm, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { presenceStore } from '../delivery/presence-store.mjs'

test('stores the Presence privately and scopes it to a conversation and Brain', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'sc-presence-test-'))
  t.after(() => rm(directory, { recursive: true, force: true }))
  const store = presenceStore(directory)
  const brian = { brain: { ref: 'project:brian', name: 'Brian' }, credential: 'fixture-credential' }
  assert.equal(await store.read('codex-thread', brian.brain.ref), null)
  await store.write('codex-thread', brian)
  assert.deepEqual(await presenceStore(directory).read('codex-thread', brian.brain.ref), brian)
  assert.equal(await store.read('other-thread', brian.brain.ref), null)
  assert.equal(await store.read('codex-thread', 'project:jill'), null)

  const privateDirectory = join(directory, 'presences')
  const [file] = await readdir(privateDirectory)
  const path = join(privateDirectory, file)
  assert.equal((await stat(privateDirectory)).mode & 0o777, 0o700)
  assert.equal((await stat(path)).mode & 0o777, 0o600)
  await chmod(path, 0o644)
  await assert.rejects(store.read('codex-thread', brian.brain.ref), /must be private/)
  await store.clear('codex-thread', brian.brain.ref)
  assert.equal(await store.read('codex-thread', brian.brain.ref), null)
})
