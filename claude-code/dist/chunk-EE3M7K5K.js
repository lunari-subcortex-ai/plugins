#!/usr/bin/env node
import {
  SubCortexClient,
  agentIdOf,
  freshAccessToken,
  listBrains,
  readCredentials
} from "./chunk-QPPPMGU4.js";
import {
  liveSessionSockets
} from "./chunk-6VMTM3IY.js";
import {
  choiceFor,
  owningClaudePid,
  read
} from "./chunk-ZJQEHJBA.js";

// src/lib/client.ts
import { mkdirSync, readFileSync, writeFileSync } from "fs";
import { homedir } from "os";
import { join } from "path";
function sessionBrain(sessionId) {
  const chosen = choiceFor(sessionId);
  if (chosen) return { brainRef: chosen.brainRef, brainName: chosen.brainName };
  const sockets = liveSessionSockets();
  const pid = owningClaudePid((candidate) => sockets.some((path) => path.endsWith(`/${candidate}.sock`)));
  const binding = pid === null ? null : read(pid);
  return binding?.brainRef ? { brainRef: binding.brainRef, brainName: binding.brainName } : null;
}
var TENANT_CACHE = join(homedir(), ".claude", "subcortex-brain-tenants.json");
async function tenantOf(brainRef, endpoint) {
  let cache = {};
  try {
    cache = JSON.parse(readFileSync(TENANT_CACHE, "utf-8"));
  } catch {
  }
  if (cache[brainRef]) return cache[brainRef];
  const brains = await listBrains(endpoint);
  for (const brain of brains) if (brain.tenantId) cache[brain.ref] = brain.tenantId;
  mkdirSync(join(homedir(), ".claude"), { recursive: true });
  writeFileSync(TENANT_CACHE, JSON.stringify(cache, null, 2), { mode: 384 });
  return cache[brainRef] ?? null;
}
async function getConfig(sessionId) {
  const credentials = readCredentials();
  if (!credentials) return null;
  const brain = sessionBrain(sessionId);
  if (!brain) return null;
  const accessToken = await freshAccessToken();
  const projectId = await tenantOf(brain.brainRef, credentials.endpoint);
  if (!projectId) return null;
  return {
    endpoint: credentials.endpoint,
    accessToken,
    brainRef: brain.brainRef,
    brainName: brain.brainName,
    projectId,
    agentId: agentIdOf(brain.brainRef)
  };
}
function createClient(config) {
  return new SubCortexClient({
    endpoint: config.endpoint,
    tenantId: config.projectId,
    apiKey: config.accessToken,
    // Which brain this session carries. The gateway resolves it inside the account and organization
    // the person approved, and scopes every request to it.
    headers: { "X-Brain-Ref": config.brainRef },
    timeoutMs: 8e3
  });
}

export {
  getConfig,
  createClient
};
//# sourceMappingURL=chunk-EE3M7K5K.js.map