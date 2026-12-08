import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js'
import { codexHomeForPluginData, openCodex } from './codex.mjs'
import { createMessagingServer } from './messaging.mjs'
import { privateFiles } from './private-files.mjs'
import { createSession } from './session.mjs'

const session = createSession(privateFiles(process.env.PLUGIN_DATA))
const codexHome = codexHomeForPluginData(process.env.PLUGIN_DATA)
createMessagingServer({ session, openAppServer: () => openCodex(undefined, { codexHome }) }).connect(new StdioServerTransport()).catch(() => {
  console.error('SubCortex could not start its local MCP server.')
  process.exitCode = 1
})
