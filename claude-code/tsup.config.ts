import { defineConfig } from 'tsup'

export default defineConfig({
  entry: {
    'hooks/session-start': 'src/hooks/session-start.ts',
    'hooks/user-prompt-submit': 'src/hooks/user-prompt-submit.ts',
    'hooks/pre-tool-use': 'src/hooks/pre-tool-use.ts',
    'hooks/post-tool-use': 'src/hooks/post-tool-use.ts',
    'hooks/session-end': 'src/hooks/session-end.ts',
    // The body: connecting, holding the stream, and showing what arrived.
    'hooks/deliver': 'src/hooks/deliver.ts',
    'body/listen': 'src/body/listen.ts',
    'body/cli': 'src/body/cli.ts',
    'body/wake': 'src/body/wake.ts',
    'body/sessions': 'src/body/sessions.ts',
    'hooks/register-session': 'src/hooks/register-session.ts',
    'hooks/forget-session': 'src/hooks/forget-session.ts',
  },
  format: ['esm'],
  platform: 'node',
  // A plugin is installed by copying its directory, and the install never builds it. So every package the scripts use
  // is bundled in, and only Node's own modules are left to resolve at runtime. Without this the built hooks imported
  // @subcortex-ai/sdk, a file: dependency the install refuses to fetch, and failed on any machine but the one that
  // built them.
  noExternal: [/.*/],
  target: 'node18',
  splitting: true,
  clean: true,
  sourcemap: true,
  banner: {
    // Each hook script is a standalone executable
    js: '#!/usr/bin/env node',
  },
})
