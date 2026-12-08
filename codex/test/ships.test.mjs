import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { test } from 'node:test'
import { build } from 'esbuild'

const root = fileURLToPath(new URL('../', import.meta.url))
const bundle = 'plugins/subcortex-delivery/server.cjs'

test('ships a Messaging server built from the current source', async () => {
  const shipped = await readFile(new URL(`../${bundle}`, import.meta.url))
  const { outputFiles: [rebuilt] } = await build({
    absWorkingDir: root,
    entryPoints: ['delivery/mcp.mjs'],
    bundle: true,
    platform: 'node',
    target: 'node22',
    format: 'cjs',
    outfile: bundle,
    write: false,
  })

  assert.ok(shipped.equals(rebuilt.contents), 'Run npm run build:delivery and commit the updated server.cjs.')
})
