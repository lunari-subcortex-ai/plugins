import { createHash, randomUUID } from 'node:crypto'
import { constants } from 'node:fs'
import { lstat, mkdir, open, rename, rm } from 'node:fs/promises'
import { join } from 'node:path'

export function presenceStore(pluginData) {
  if (!pluginData) throw new Error('Codex did not provide a private plugin data directory.')
  const directory = join(pluginData, 'presences')

  const pathFor = (threadId, ref) =>
    join(directory, createHash('sha256').update(JSON.stringify([threadId, ref])).digest('hex') + '.json')

  async function ensureDirectory() {
    await mkdir(directory, { recursive: true, mode: 0o700 })
    const info = await lstat(directory)
    if (!info.isDirectory() || info.uid !== process.getuid() || (info.mode & 0o077) !== 0) {
      throw new Error('The Presence credential directory must be private to the current user.')
    }
  }

  return {
    async read(threadId, ref) {
      await ensureDirectory()
      let file
      try {
        file = await open(pathFor(threadId, ref), constants.O_RDONLY | constants.O_NOFOLLOW)
        const info = await file.stat()
        if (!info.isFile() || info.uid !== process.getuid() || (info.mode & 0o077) !== 0) {
          throw new Error('The saved Presence credential file must be private to the current user.')
        }
        const enrollment = JSON.parse(await file.readFile('utf8'))
        if (enrollment?.brain?.ref !== ref || typeof enrollment.brain.name !== 'string'
          || typeof enrollment.credential !== 'string' || !enrollment.credential) {
          throw new Error('The saved Presence credential is invalid.')
        }
        return enrollment
      } catch (error) {
        if (error.code !== 'ENOENT') throw error
        return null
      } finally {
        await file?.close()
      }
    },

    async write(threadId, enrollment) {
      await ensureDirectory()
      const path = pathFor(threadId, enrollment.brain.ref)
      const staging = join(directory, randomUUID() + '.tmp')
      const file = await open(staging, 'wx', 0o600)
      try {
        try {
          await file.writeFile(JSON.stringify(enrollment))
        } finally {
          await file.close()
        }
        await rename(staging, path)
      } finally {
        await rm(staging, { force: true })
      }
    },

    async clear(threadId, ref) {
      await ensureDirectory()
      await rm(pathFor(threadId, ref), { force: true })
    },
  }
}
