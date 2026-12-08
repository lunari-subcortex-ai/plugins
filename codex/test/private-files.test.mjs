import assert from 'node:assert/strict'
import { chmod, mkdtemp, readdir, rm, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { privateFiles } from '../delivery/private-files.mjs'

test('stores authorization and conversation bindings privately', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'sc-presence-test-'))
  t.after(() => rm(directory, { recursive: true, force: true }))
  const store = privateFiles(directory)
  const grant = { clientId: 'fixture-client', accessToken: 'fixture-credential' }
  assert.equal(await store.read('authorization'), null)
  await store.write('authorization', grant)
  assert.deepEqual(await privateFiles(directory).read('authorization'), grant)
  assert.equal(await store.read('thread:other-thread'), null)

  const privateDirectory = join(directory, 'connection')
  const [file] = await readdir(privateDirectory)
  const path = join(privateDirectory, file)
  assert.equal((await stat(privateDirectory)).mode & 0o777, 0o700)
  assert.equal((await stat(path)).mode & 0o777, 0o600)
  await chmod(path, 0o644)
  await assert.rejects(store.read('authorization'), /not private/)
})
