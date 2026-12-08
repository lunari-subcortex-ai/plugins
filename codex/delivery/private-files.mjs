import { createHash, randomUUID } from 'node:crypto'
import { constants } from 'node:fs'
import { link, lstat, mkdir, open, rename, rm, unlink } from 'node:fs/promises'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'

export function privateFiles(pluginData) {
  if (!pluginData) throw new Error('Codex did not provide a private plugin data directory.')
  const directory = join(pluginData, 'connection')
  const pathFor = key => join(directory, createHash('sha256').update(key).digest('hex'))

  async function ensureDirectory() {
    await mkdir(directory, { recursive: true, mode: 0o700 })
    const info = await lstat(directory)
    if (!info.isDirectory() || info.uid !== process.getuid() || (info.mode & 0o077) !== 0) {
      throw new Error('The SubCortex data directory must be private to the current user.')
    }
  }

  async function readPath(path) {
    let file
    try {
      file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW)
      const info = await file.stat()
      if (!info.isFile() || info.uid !== process.getuid() || (info.mode & 0o077) !== 0) {
        throw new Error('A SubCortex data file is not private to the current user.')
      }
      return JSON.parse(await file.readFile('utf8'))
    } catch (error) {
      if (error.code !== 'ENOENT') throw error
      return null
    } finally {
      await file?.close()
    }
  }

  async function tryLock(key) {
    await ensureDirectory()
    const path = pathFor(`lock:${key}`)
    // A hard link installs a complete owner record atomically. A separate recovery lock
    // prevents simultaneous readers from unlinking a live replacement for a dead owner.
    const owner = `${path}.${randomUUID()}`
    const handle = await open(owner, 'wx', 0o600)
    try {
      await handle.writeFile(JSON.stringify(process.pid))
    } finally {
      await handle.close()
    }
    try {
      await link(owner, path)
      return () => unlink(path)
    } catch (error) {
      if (error.code !== 'EEXIST') throw error
      const pid = await readPath(path)
      if (typeof pid !== 'number') return null
      try {
        process.kill(pid, 0)
      } catch (error) {
        if (error.code !== 'ESRCH') return null
        // Only one contender may recover this specific owner record.
        const recovery = `${path}.recover-${pid}`
        try {
          await link(owner, recovery)
        } catch (error) {
          if (error.code === 'EEXIST') return null
          throw error
        }
        try {
          if (await readPath(path) === pid) await unlink(path)
        } finally {
          await unlink(recovery)
        }
      }
      return null
    } finally {
      await rm(owner, { force: true })
    }
  }

  return {
    tryLock,
    async locked(key, operation) {
      const deadline = Date.now() + 20_000
      while (Date.now() < deadline) {
        const release = await tryLock(key)
        if (release) {
          try { return await operation() } finally { await release() }
        }
        await delay(100)
      }
      throw new Error('Another SubCortex process is using this connection. Try again shortly.')
    },
    async read(key) {
      await ensureDirectory()
      return readPath(pathFor(key))
    },
    async write(key, value) {
      await ensureDirectory()
      const path = pathFor(key)
      const staging = `${path}.${randomUUID()}`
      try {
        const handle = await open(staging, 'wx', 0o600)
        try {
          await handle.writeFile(JSON.stringify(value))
          await handle.sync()
        } finally {
          await handle.close()
        }
        await rename(staging, path)
      } finally {
        await rm(staging, { force: true })
      }
    },
  }
}
