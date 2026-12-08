import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js'
import { createMessagingServer } from './messaging.mjs'
import { presenceStore } from './presence-store.mjs'

const store = presenceStore(process.env.PLUGIN_DATA)
createMessagingServer({ store }).connect(new StdioServerTransport()).catch(() => {
  console.error('SubCortex Messaging could not start its local MCP server.')
  process.exitCode = 1
})
