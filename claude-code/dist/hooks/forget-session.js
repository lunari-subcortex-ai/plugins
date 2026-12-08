#!/usr/bin/env node
import {
  readInput
} from "../chunk-PIVIVVZ3.js";
import {
  liveSessionSockets
} from "../chunk-6VMTM3IY.js";
import {
  forget,
  owningClaudePid
} from "../chunk-ZJQEHJBA.js";

// src/hooks/forget-session.ts
function hasSocket(pid) {
  return liveSessionSockets().some((path) => path.endsWith(`/${pid}.sock`));
}
async function main() {
  await readInput().catch(() => null);
  const pid = owningClaudePid(hasSocket) ?? process.ppid;
  if (pid) forget(pid);
  process.exit(0);
}
main().catch(() => process.exit(0));
//# sourceMappingURL=forget-session.js.map