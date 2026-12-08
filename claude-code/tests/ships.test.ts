import { describe, it, expect } from 'vitest'
import { builtinModules } from 'node:module'
import { existsSync, readFileSync, readdirSync, rmSync, statSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { join, relative } from 'node:path'

/**
 * What an install receives is what it runs.
 *
 * A Claude Code plugin is installed by copying this directory. The install fetches a plugin's registry packages but
 * never builds it, and it refuses any dependency that is not a registry package and version range. Two things made
 * this plugin run on one machine only: dist/ was ignored by git, so an install had no compiled code for any hook or
 * command to run, and the built code imported @subcortex-ai/sdk instead of carrying it, while that package was a
 * `file:` dependency on a path that exists only on the machine that built it, so the install refused to fetch it and
 * said parts of the plugin might not work. Both passed every other test here, because the tests run where
 * node_modules is. The SDK is now bundled into dist/ and listed only as a build dependency.
 *
 * So this asserts the contract an install depends on: every file the manifest, the hooks and the commands name is in
 * the repository, and the built code needs nothing beyond Node's own modules.
 */

const ROOT = join(__dirname, '..')
const PLUGIN_ROOT = '${CLAUDE_PLUGIN_ROOT}'
const builtins = new Set(builtinModules.flatMap((m) => [m, `node:${m}`]))

function filesUnder(dir: string): string[] {
  return readdirSync(dir).flatMap((entry) => {
    const path = join(dir, entry)
    return statSync(path).isDirectory() ? filesUnder(path) : [path]
  })
}

/** A path as a hook or command names it, resolved against this repository. */
function inRepo(pluginPath: string): string {
  return join(ROOT, pluginPath.replace(PLUGIN_ROOT, '').replace(/^\//, ''))
}

describe('what an install receives', () => {
  it('ships the compiled code: dist/ is tracked, not ignored', () => {
    const ignore = readFileSync(join(ROOT, '.gitignore'), 'utf-8').split('\n').map((line) => line.trim())
    expect(ignore).not.toContain('dist/')
    expect(ignore).not.toContain('dist')
    expect(existsSync(join(ROOT, 'dist'))).toBe(true)
  })

  it('has every script each hook runs', () => {
    const { hooks } = JSON.parse(readFileSync(join(ROOT, 'hooks', 'hooks.json'), 'utf-8')) as {
      hooks: Record<string, Array<{ hooks: Array<{ command: string; args?: string[] }> }>>
    }
    const scripts = Object.values(hooks).flatMap((groups) => groups.flatMap((group) => group.hooks.flatMap((hook) => hook.args ?? [])))
    expect(scripts.length).toBeGreaterThan(0)
    for (const script of scripts) expect(existsSync(inRepo(script)), `${script} is not in the repository`).toBe(true)
  })

  it('has every script each command runs', () => {
    const referenced = readdirSync(join(ROOT, 'commands'))
      .filter((file) => file.endsWith('.md'))
      .flatMap((file) => readFileSync(join(ROOT, 'commands', file), 'utf-8').match(/\$\{CLAUDE_PLUGIN_ROOT\}\/[\w./-]+\.js/g) ?? [])
    expect(referenced.length).toBeGreaterThan(0)
    for (const script of new Set(referenced)) expect(existsSync(inRepo(script)), `${script} is not in the repository`).toBe(true)
  })

  it('has every agent the manifest names', () => {
    const manifest = JSON.parse(readFileSync(join(ROOT, '.claude-plugin', 'plugin.json'), 'utf-8')) as { agents?: string | string[] }
    const agents = typeof manifest.agents === 'string' ? [manifest.agents] : (manifest.agents ?? [])
    for (const agent of agents) expect(existsSync(join(ROOT, agent)), `${agent} is not in the repository`).toBe(true)
  })

  it('calls no dynamic require, which throws in the ES module the plugin ships as', () => {
    // The bundler turns a `require()` in the source into `__require()`, a shim that throws
    // "Dynamic require is not supported" at runtime, because the plugin runs as an ES module. Tests
    // that run the source never see it: their runtime supplies `require`. One sat in the inbox's
    // drain, its throw swallowed by a catch, and left an empty file behind on every drain (49 on one
    // machine, 2026-12-08). So the check is made on what ships.
    const calls = filesUnder(join(ROOT, 'dist'))
      .filter(file => file.endsWith('.js'))
      .flatMap(file => (readFileSync(file, 'utf-8').match(/__require\(/g) ?? []).map(() => relative(ROOT, file)))
    expect(calls).toEqual([])
  })

  it('ships the build of this source, not an older one', () => {
    // dist/ is a second copy of src/, committed beside it. A change to src/ committed without a rebuild
    // would ship the old behavior to every install while every other test here passed against src/.
    // So the source is built afresh and each script compared with the one that ships.
    //
    // The fresh build is written beside dist/, at the same depth. The build is deterministic, but each
    // chunk's name is a hash that takes in the paths from the output back to src/: two builds into two
    // temporary directories agree with each other and with nothing in the repository, so a build outside
    // it reads every chunk as stale. Measured, not assumed: one built here is byte-identical to dist/.
    const fresh = join(ROOT, `.dist-check-${process.pid}`)
    try {
      execFileSync(join(ROOT, 'node_modules', '.bin', 'tsup'), ['--out-dir', fresh], { cwd: ROOT, stdio: 'pipe' })
      const scripts = (dir: string) => filesUnder(dir).filter((path) => path.endsWith('.js')).map((path) => relative(dir, path)).sort()
      expect(scripts(join(ROOT, 'dist'))).toEqual(scripts(fresh))
      const stale = scripts(fresh).filter((script) => readFileSync(join(fresh, script), 'utf-8') !== readFileSync(join(ROOT, 'dist', script), 'utf-8'))
      expect(stale, `dist/ is older than src/ for: ${stale.join(', ')}. Run npm run build and commit dist/.`).toEqual([])
    } finally {
      rmSync(fresh, { recursive: true, force: true })
    }
  }, 60_000)

  it('needs nothing at runtime but Node\'s own modules', () => {
    const outside: string[] = []
    for (const file of filesUnder(join(ROOT, 'dist')).filter((path) => path.endsWith('.js'))) {
      const source = readFileSync(file, 'utf-8')
      const specifiers = [
        // An import or export statement, which starts a line and cannot cross a quote: a string that
        // happens to read `from "…"`, such as a message heading, is text, not a dependency.
        ...source.matchAll(/^(?:import|export)\s[^`'"]*?\bfrom\s*['"]([^'"]+)['"]/gm),
        ...source.matchAll(/\bimport\s*\(\s*['"]([^'"]+)['"]\s*\)/g),
        ...source.matchAll(/\brequire\s*\(\s*['"]([^'"]+)['"]\s*\)/g),
      ].map((match) => match[1])
      for (const specifier of specifiers) {
        // A relative import is a chunk of this build; anything else must be one of Node's own modules.
        if (specifier.startsWith('.') || builtins.has(specifier)) continue
        outside.push(`${file.replace(ROOT, '')}: ${specifier}`)
      }
    }
    expect(outside).toEqual([])
  })
})
