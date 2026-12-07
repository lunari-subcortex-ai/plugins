#!/usr/bin/env node
var __require = /* @__PURE__ */ ((x) => typeof require !== "undefined" ? require : typeof Proxy !== "undefined" ? new Proxy(x, {
  get: (a, b) => (typeof require !== "undefined" ? require : a)[b]
}) : x)(function(x) {
  if (typeof require !== "undefined") return require.apply(this, arguments);
  throw Error('Dynamic require of "' + x + '" is not supported');
});

// src/body/sessions.ts
import { mkdirSync, readdirSync, readFileSync, unlinkSync, writeFileSync } from "fs";
import { homedir } from "os";
import { join } from "path";
var DIR = join(homedir(), ".claude", "subcortex-sessions");
function pathFor(pid) {
  return join(DIR, `${String(pid).replace(/[^0-9]/g, "")}.json`);
}
function owningClaudePid(socketExists) {
  let pid = process.ppid;
  for (let hop = 0; hop < 6 && pid && pid > 1; hop++) {
    if (socketExists(pid)) return pid;
    try {
      const procStatus = readFileSync(`/proc/${pid}/status`, "utf-8");
      const parentPid = /^PPid:\s*(\d+)$/m.exec(procStatus)?.[1];
      pid = parentPid ? Number(parentPid) : void 0;
    } catch {
      return null;
    }
  }
  return null;
}
function register(binding) {
  mkdirSync(DIR, { recursive: true });
  const existing = read(binding.pid);
  const merged = { ...existing, ...binding };
  writeFileSync(pathFor(binding.pid), JSON.stringify(merged, null, 2), { mode: 384 });
}
function read(pid) {
  try {
    return JSON.parse(readFileSync(pathFor(pid), "utf-8"));
  } catch {
    return null;
  }
}
function forget(pid) {
  try {
    unlinkSync(pathFor(pid));
  } catch {
  }
}
function liveBindings() {
  let entries;
  try {
    entries = readdirSync(DIR);
  } catch {
    return [];
  }
  const live = [];
  for (const entry of entries) {
    if (!/^\d+\.json$/.test(entry)) continue;
    const path = join(DIR, entry);
    let binding;
    try {
      binding = JSON.parse(readFileSync(path, "utf-8"));
    } catch {
      continue;
    }
    try {
      process.kill(binding.pid, 0);
      live.push(binding);
    } catch {
      try {
        unlinkSync(path);
      } catch {
      }
    }
  }
  return live;
}
function sessionsCarrying(brainAgentId) {
  return liveBindings().filter((binding) => binding.brainAgentId === brainAgentId);
}
var CHOICES = join(homedir(), ".claude", "subcortex-session-brains.json");
var CHOICE_LIFETIME_MS = 30 * 24 * 60 * 60 * 1e3;
function readChoices() {
  try {
    return JSON.parse(readFileSync(CHOICES, "utf-8"));
  } catch {
    return {};
  }
}
function writeChoices(choices) {
  const cutoff = Date.now() - CHOICE_LIFETIME_MS;
  const kept = Object.fromEntries(
    Object.entries(choices).filter(([, choice]) => Date.parse(choice.chosenAt) > cutoff)
  );
  mkdirSync(join(homedir(), ".claude"), { recursive: true });
  writeFileSync(CHOICES, JSON.stringify(kept, null, 2), { mode: 384 });
}
function rememberChoice(sessionId, choice) {
  if (!sessionId) return;
  writeChoices({ ...readChoices(), [sessionId]: { ...choice, chosenAt: (/* @__PURE__ */ new Date()).toISOString() } });
}
function forgetChoice(sessionId) {
  if (!sessionId) return;
  const choices = readChoices();
  if (!(sessionId in choices)) return;
  delete choices[sessionId];
  writeChoices(choices);
}
function choiceFor(sessionId) {
  if (!sessionId) return null;
  return readChoices()[sessionId] ?? null;
}
function bindingAtStart(sessionId, pid, cwd) {
  const choice = choiceFor(sessionId);
  return {
    sessionId,
    pid,
    brainRef: choice?.brainRef ?? null,
    brainAgentId: choice?.brainAgentId ?? null,
    brainName: choice?.brainName,
    startedAt: (/* @__PURE__ */ new Date()).toISOString(),
    cwd
  };
}

export {
  __require,
  owningClaudePid,
  register,
  read,
  forget,
  liveBindings,
  sessionsCarrying,
  rememberChoice,
  forgetChoice,
  choiceFor,
  bindingAtStart
};
//# sourceMappingURL=chunk-MWRYHDWG.js.map