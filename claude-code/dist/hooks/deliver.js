#!/usr/bin/env node
import {
  readInput,
  writeContext
} from "../chunk-PIVIVVZ3.js";
import {
  ensureListener
} from "../chunk-SU7537LU.js";
import {
  asContext,
  drain
} from "../chunk-ZCWFG3DR.js";
import "../chunk-ZYL2EGLG.js";
import {
  liveSessionSockets
} from "../chunk-6VMTM3IY.js";
import {
  owningClaudePid,
  read
} from "../chunk-ZJQEHJBA.js";

// src/hooks/deliver.ts
function owningPid() {
  const sockets = liveSessionSockets();
  return owningClaudePid((pid) => sockets.some((path) => path.endsWith(`/${pid}.sock`)));
}
async function main() {
  await readInput().catch(() => null);
  try {
    ensureListener();
  } catch {
  }
  let messages;
  try {
    const pid = owningPid();
    const carrying = pid === null ? null : read(pid);
    if (!carrying?.brainAgentId) process.exit(0);
    messages = drain(carrying.brainAgentId, carrying.pid);
  } catch {
    process.exit(0);
  }
  if (!messages || messages.length === 0) process.exit(0);
  writeContext(asContext(messages), "UserPromptSubmit");
  process.exit(0);
}
main().catch(() => process.exit(0));
//# sourceMappingURL=deliver.js.map