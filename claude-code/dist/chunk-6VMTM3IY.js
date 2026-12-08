#!/usr/bin/env node
import {
  sessionsCarrying
} from "./chunk-ZJQEHJBA.js";

// src/body/wake.ts
import { connect } from "net";
import { randomUUID } from "crypto";
import { readdirSync, statSync } from "fs";
import { join } from "path";
var SOCKET_DIRECTORIES = [
  `/run/user/${typeof process.getuid === "function" ? process.getuid() : 1e3}/cc-socks`,
  "/tmp/cc-socks"
];
var SOCKET_NAME = /^(\d+)(-[0-9a-f]{8})?\.sock$/;
function liveSessionSockets() {
  const found = [];
  for (const directory of SOCKET_DIRECTORIES) {
    let entries;
    try {
      entries = readdirSync(directory);
    } catch {
      continue;
    }
    for (const entry of entries) {
      const match = SOCKET_NAME.exec(entry);
      if (!match) continue;
      const path = join(directory, entry);
      try {
        if (!statSync(path).isSocket()) continue;
        process.kill(Number(match[1]), 0);
        found.push(path);
      } catch {
      }
    }
  }
  return found;
}
function socketFor(pid) {
  for (const directory of SOCKET_DIRECTORIES) {
    const path = join(directory, `${pid}.sock`);
    try {
      if (statSync(path).isSocket()) return path;
    } catch {
    }
  }
  return null;
}
function envelope({ fromName, fromAddress, body }) {
  return `<cross-session-message from="${fromAddress}" from-name="${fromName}">
${body}
</cross-session-message>`;
}
function deliverTo(path, payload, timeoutMs) {
  return new Promise((resolve) => {
    let settled = false;
    const done = (ok) => {
      if (settled) return;
      settled = true;
      resolve(ok);
    };
    let socket;
    try {
      socket = connect(path);
    } catch {
      done(false);
      return;
    }
    socket.setTimeout(timeoutMs);
    socket.on("timeout", () => {
      socket.destroy();
      done(false);
    });
    socket.on("error", () => {
      socket.destroy();
      done(false);
    });
    socket.on("connect", () => {
      const frame = JSON.stringify({
        msgV: 1,
        msg_id: randomUUID(),
        type: "user",
        message: { role: "user", content: envelope(payload) },
        // Shown at the next opportunity rather than interrupting a tool mid-run.
        priority: "next",
        from: payload.fromAddress
      });
      socket.end(frame + "\n", () => done(true));
    });
  });
}
async function wakeSessions(payload, timeoutMs = 1500) {
  const targets = sessionsCarrying(payload.forBrainAgentId).map((binding) => ({ pid: binding.pid, path: socketFor(binding.pid) })).filter((target) => target.path !== null);
  if (targets.length === 0) return [];
  const results = await Promise.all(targets.map((target) => deliverTo(target.path, payload, timeoutMs)));
  return targets.filter((_, index) => results[index]).map((target) => target.pid);
}

export {
  liveSessionSockets,
  wakeSessions
};
//# sourceMappingURL=chunk-6VMTM3IY.js.map