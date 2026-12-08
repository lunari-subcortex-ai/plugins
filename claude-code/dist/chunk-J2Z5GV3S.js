#!/usr/bin/env node
import {
  log,
  removePidFile,
  running
} from "./chunk-U75OFCGV.js";
import {
  readCredentials
} from "./chunk-ZYL2EGLG.js";

// src/body/ensure-listener.ts
import { spawn } from "child_process";
import { existsSync } from "fs";
import { dirname, join } from "path";
import { fileURLToPath } from "url";
function ensureListener() {
  if (!readCredentials()) return "not-connected";
  if (running()) return "running";
  const entry = listenerEntry(dirname(fileURLToPath(import.meta.url)));
  if (!entry) {
    log(`cannot start: listen.js is not beside ${fileURLToPath(import.meta.url)} or in its body/ folder`);
    return "missing";
  }
  const child = spawn(process.execPath, [entry], {
    detached: true,
    stdio: "ignore",
    env: process.env
  });
  child.unref();
  return "started";
}
function listenerEntry(here) {
  for (const candidate of [join(here, "listen.js"), join(here, "body", "listen.js")]) {
    if (existsSync(candidate)) return candidate;
  }
  return null;
}
function restartListener() {
  const pid = running();
  if (pid) {
    try {
      process.kill(pid, "SIGTERM");
    } catch {
    }
    try {
      removePidFile();
    } catch {
    }
  }
  const outcome = ensureListener();
  return outcome === "started" && pid ? "restarted" : outcome;
}

export {
  ensureListener,
  restartListener
};
//# sourceMappingURL=chunk-J2Z5GV3S.js.map