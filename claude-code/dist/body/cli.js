#!/usr/bin/env node
import {
  restartListener
} from "../chunk-SU7537LU.js";
import {
  drain,
  heading,
  inboxPath,
  running
} from "../chunk-ZCWFG3DR.js";
import {
  agentIdOf,
  brainCredential,
  clearCredentials,
  collectPresence,
  connect,
  freshAccessToken,
  listBrains,
  readCredentials
} from "../chunk-ZYL2EGLG.js";
import {
  liveSessionSockets
} from "../chunk-6VMTM3IY.js";
import {
  forget,
  forgetChoice,
  liveBindings,
  owningClaudePid,
  read,
  register,
  rememberChoice
} from "../chunk-ZJQEHJBA.js";

// src/body/resolve-brain.ts
function resolveBrain(brains, asked) {
  const byRef = brains.find((brain) => brain.ref === asked);
  if (byRef) return { kind: "one", brain: byRef };
  const wanted = asked.trim().toLowerCase();
  if (wanted === "") return { kind: "none" };
  const steps = [
    (brain) => brain.name.toLowerCase() === wanted,
    (brain) => brain.name.toLowerCase().startsWith(wanted)
  ];
  for (const matches of steps) {
    const found = brains.filter(matches);
    if (found.length === 1) return { kind: "one", brain: found[0] };
    if (found.length > 1) return { kind: "ambiguous", candidates: found };
  }
  return { kind: "none" };
}
function describeCandidate(brain) {
  return `${brain.name}${brain.projectName ? ` (${brain.projectName})` : ""}: ${brain.ref}`;
}

// src/body/collaboration.ts
async function consoleTool(endpoint, brainRef, name, args = {}, fetchImpl = fetch) {
  const token = await freshAccessToken();
  const response = await fetchImpl(`${endpoint}/api/mcp`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${token}`,
      "X-Brain-Ref": brainRef
    },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } })
  });
  if (!response.ok) throw new Error(`SubCortex refused the call (${response.status}): ${await response.text()}`);
  const answer = await response.json();
  if (answer.error) return { ok: false, text: answer.error.message ?? "The call failed", structured: {} };
  return {
    ok: answer.result?.isError !== true,
    text: answer.result?.content?.[0]?.text ?? "",
    structured: answer.result?.structuredContent ?? {}
  };
}
function describeCollaborator(label) {
  return `${label.brainName} (${label.accountName}, ${label.orgName})`;
}
function resolveCollaborator(collaborations, asked) {
  const byId = collaborations.find((item) => item.id === asked.trim());
  if (byId) return { kind: "one", collaboration: byId };
  const wanted = normalize(asked);
  if (!wanted) return { kind: "none" };
  const names = (item) => [
    item.other.brainName,
    item.other.accountName,
    `${item.other.accountName}'s ${item.other.brainName}`,
    `${item.other.accountName} ${item.other.brainName}`,
    describeCollaborator(item.other)
  ].map(normalize);
  const steps = [
    (item) => names(item).some((name) => name === wanted),
    (item) => names(item).some((name) => name.startsWith(wanted))
  ];
  for (const matches of steps) {
    const found = collaborations.filter(matches);
    if (found.length === 1) return { kind: "one", collaboration: found[0] };
    if (found.length > 1) return { kind: "ambiguous", candidates: found };
  }
  return { kind: "none" };
}
function normalize(text) {
  return text.trim().toLowerCase().replace(/[’`]/g, "'").replace(/\s+/g, " ");
}
function describeCollaboration(item) {
  const status = item.state === "pending" ? item.awaitingYou ? "waiting for you to confirm in the SubCortex console" : `waiting for ${item.other.accountName} to confirm` : item.state;
  return `${describeCollaborator(item.other)}: ${status} (${item.id})`;
}

// src/body/cli.ts
async function cmdConnect() {
  const result = await connect();
  const { credentials } = result;
  process.stdout.write(
    `
Connected. This body carries ${credentials.brainName ?? credentials.brainRef ?? "a brain"}${credentials.projectName ? ` in ${credentials.projectName}` : ""}.
`
  );
  const pid = thisTab();
  const ref = credentials.brainRef;
  if (pid && ref) {
    const agentId = ref.slice(ref.indexOf(":") + 1);
    register({ pid, brainRef: ref, brainAgentId: agentId, brainName: credentials.brainName, startedAt: (/* @__PURE__ */ new Date()).toISOString(), cwd: process.cwd() });
    rememberChoice(read(pid)?.sessionId, { brainRef: ref, brainAgentId: agentId, brainName: credentials.brainName });
    process.stdout.write(`This session now carries ${credentials.brainName ?? ref}.
`);
  }
  if (result.presenceUnavailable) {
    process.stdout.write(`No Connective stream: ${result.presenceUnavailable}
`);
  } else if (result.presence) {
    const started = restartListener();
    process.stdout.write(`Listening for messages (${started}).
`);
  }
  process.stdout.write(
    "Other sessions carry a brain once you run /subcortex:subcortex-use <brain> in them.\n"
  );
  return 0;
}
function thisTab() {
  const sockets = liveSessionSockets();
  return owningClaudePid((pid) => sockets.some((path) => path.endsWith(`/${pid}.sock`)));
}
async function cmdUse(name) {
  if (!name) {
    process.stderr.write("Usage: subcortex use <brain name or ref>\n");
    return 1;
  }
  const credentials = readCredentials();
  if (!credentials) {
    process.stderr.write("Not connected. Run: subcortex connect\n");
    return 1;
  }
  const pid = thisTab();
  if (!pid) {
    process.stderr.write("Could not tell which Claude Code session this is, so nothing was bound.\n");
    return 1;
  }
  const brains = await listBrains(credentials.endpoint);
  const resolution = resolveBrain(brains, name);
  if (resolution.kind === "none") {
    process.stderr.write(
      `No brain called "${name}". This account can carry: ${brains.map((b) => b.name).join(", ") || "none"}
`
    );
    return 1;
  }
  if (resolution.kind === "ambiguous") {
    process.stderr.write(
      `More than one brain answers to "${name}", so nothing was bound. Name it by its ref:
` + resolution.candidates.map((candidate) => `  ${describeCandidate(candidate)}
`).join("")
    );
    return 1;
  }
  const brain = resolution.brain;
  const agentId = brain.ref.split(":").slice(1).join(":");
  await collectPresence({ brain: brain.ref, label: `claude-code pid ${pid}` });
  register({
    pid,
    brainRef: brain.ref,
    brainAgentId: agentId,
    brainName: brain.name,
    startedAt: (/* @__PURE__ */ new Date()).toISOString(),
    cwd: process.cwd()
  });
  rememberChoice(read(pid)?.sessionId, { brainRef: brain.ref, brainAgentId: agentId, brainName: brain.name });
  restartListener();
  process.stdout.write(
    `This session now carries ${brain.name}${brain.projectName ? ` (${brain.projectName})` : ""}.
Messages addressed to this brain arrive here. Other sessions are unaffected.
`
  );
  return 0;
}
async function cmdLeave() {
  const pid = thisTab();
  if (!pid) {
    process.stderr.write("Could not tell which Claude Code session this is.\n");
    return 1;
  }
  const existing = read(pid);
  forget(pid);
  forgetChoice(existing?.sessionId);
  process.stdout.write(
    existing?.brainName ? `This session is no longer carrying ${existing.brainName}. Messages for it will not arrive here.
` : "This session was not carrying a brain.\n"
  );
  restartListener();
  process.stdout.write("The body itself stays connected; `subcortex disconnect` forgets its credentials.\n");
  return 0;
}
async function cmdStatus() {
  const credentials = readCredentials();
  if (!credentials) {
    process.stdout.write("Not connected. Run: subcortex connect\n\n");
    showBindings();
    return 1;
  }
  const pid = running();
  process.stdout.write(
    [
      `Brain:     ${credentials.brainName ?? credentials.brainRef ?? "unknown"}${credentials.projectName ? ` (${credentials.projectName})` : ""}`,
      `Endpoint:  ${credentials.endpoint}`,
      // Whether, never what.
      `Presence:  ${credentials.presenceCredential ? "held" : "none yet"}`,
      `Listener:  ${pid ? `running as ${pid}` : "not running"}`,
      `Inbox:     ${inboxPath()}`,
      ""
    ].join("\n")
  );
  showBindings();
  return 0;
}
function showBindings() {
  const bindings = liveBindings();
  const here = thisTab();
  if (bindings.length === 0) {
    process.stdout.write("No session is carrying a brain. Run `subcortex use <brain>` in a session.\n");
    return;
  }
  process.stdout.write("Sessions carrying a brain:\n");
  for (const binding of bindings) {
    process.stdout.write(
      `  ${binding.pid === here ? "*" : " "} pid ${binding.pid}: ${binding.brainName ?? binding.brainAgentId ?? "none"}${binding.cwd ? ` \u2014 ${binding.cwd}` : ""}
`
    );
  }
  process.stdout.write("  (* is this session)\n");
}
function sender() {
  const carrying = carried();
  if ("error" in carrying) return carrying;
  const { ref, name } = carrying;
  const credential = brainCredential(ref);
  if (!credential) return { error: `This machine holds no presence for ${name}. Run: subcortex use ${name}` };
  return { ref, name, credential };
}
function carried() {
  const credentials = readCredentials();
  if (!credentials) return { error: "Not connected. Run: subcortex connect" };
  const pid = thisTab();
  const binding = pid === null ? null : read(pid);
  const ref = pid === null ? credentials.brainRef : binding?.brainRef ?? null;
  const name = (pid === null ? credentials.brainName : binding?.brainName) ?? ref ?? "this brain";
  if (!ref) return { error: "This session carries no brain, so it has nobody to act as. Run: subcortex use <brain>" };
  return { endpoint: credentials.endpoint, ref, name };
}
async function collaborationsOf(endpoint, ref) {
  const answer = await consoleTool(endpoint, ref, "list_collaborations");
  if (!answer.ok) throw new Error(answer.text);
  return answer.structured.collaborations ?? [];
}
async function cmdSend(to, text, options = {}) {
  if (!to || !text.trim()) {
    process.stderr.write("Usage: subcortex send <brain> [--thread <thread>] <message | ->\n");
    return 1;
  }
  const credentials = readCredentials();
  const from = sender();
  if (!credentials || "error" in from) {
    process.stderr.write(`${"error" in from ? from.error : "Not connected. Run: subcortex connect"}
`);
    return 1;
  }
  const brains = await listBrains(credentials.endpoint);
  const project = from.ref.split(":")[0];
  const eligible = brains.filter((brain) => brain.ref.split(":")[0] === project);
  const matches = eligible.filter((brain) => agentIdOf(brain.ref) === to);
  const resolution = matches.length === 1 ? { kind: "one", brain: matches[0] } : resolveBrain(eligible, to);
  const active = (await collaborationsOf(credentials.endpoint, from.ref)).filter((item) => item.state === "active");
  const across = resolveCollaborator(active, to);
  const localOne = resolution.kind === "one";
  const acrossOne = across.kind === "one";
  if (acrossOne && resolution.kind === "none") {
    return sendAcross(credentials.endpoint, from, across.collaboration, text, options);
  }
  if (!localOne || across.kind !== "none") {
    const candidates = [
      ...(resolution.kind === "one" ? [resolution.brain] : resolution.kind === "ambiguous" ? resolution.candidates : []).map(describeCandidate),
      ...(across.kind === "one" ? [across.collaboration] : across.kind === "ambiguous" ? across.candidates : []).map((item) => `${describeCollaborator(item.other)}, another account: ${item.id}`)
    ];
    const detail = candidates.length > 0 ? ` More than one brain answers to it. Choose one by its ref: ${candidates.join("; ")}.` : " Choose a brain in the sender\u2019s project, or a collaborator (`subcortex collaborate list`).";
    process.stderr.write(`Could not resolve recipient "${to}".${detail}
`);
    return 1;
  }
  const recipient = resolution.brain;
  const response = await fetch(`${credentials.endpoint}/api/v1/connective/body/messages`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${from.credential}`,
      "Content-Type": "application/json"
    },
    body: JSON.stringify({
      to: agentIdOf(recipient.ref),
      body: text,
      ...options.thread ? { thread: options.thread } : {}
    })
  });
  if (!response.ok) {
    process.stderr.write(`Could not send (${response.status}): ${await response.text()}
`);
    return 1;
  }
  const receipt = await response.json();
  if (receipt.message?.seq === void 0) {
    process.stderr.write("SubCortex did not return a send receipt. Check the log before retrying.\n");
    return 1;
  }
  const thread = receipt.message.thread ?? receipt.message.id;
  process.stdout.write(`Recorded message #${receipt.message.seq} from ${from.name} to ${recipient.name}${thread ? `, thread ${thread}` : ""}.` + (receipt.delivered_to === 0 ? " No session carrying it is open; it arrives when one opens." : receipt.delivered_to === void 0 ? "" : ` Delivered to ${receipt.delivered_to} live Presence${receipt.delivered_to === 1 ? "" : "s"}.`) + "\n");
  return 0;
}
async function sendAcross(endpoint, from, collaboration, text, options) {
  const answer = await consoleTool(endpoint, from.ref, "send_message", {
    collaboration: collaboration.id,
    body: text,
    ...options.thread ? { thread: options.thread } : {}
  });
  if (!answer.ok) {
    process.stderr.write(`Could not send to ${describeCollaborator(collaboration.other)}: ${answer.text}
`);
    return 1;
  }
  const seq = answer.structured.seq;
  const delivered = answer.structured.deliveredTo;
  process.stdout.write(`Recorded message #${seq} from ${from.name} to ${describeCollaborator(collaboration.other)}, another account.` + (delivered === 0 ? " No session carrying it is open; it arrives when one opens." : delivered === void 0 ? "" : ` Delivered to ${delivered} live Presence${delivered === 1 ? "" : "s"}.`) + "\n");
  return 0;
}
async function cmdCollaborate(sub, rest, stdin = readStdin) {
  const carrying = carried();
  if ("error" in carrying) {
    process.stderr.write(`${carrying.error}
`);
    return 1;
  }
  const { endpoint, ref, name } = carrying;
  switch (sub) {
    case "new": {
      const answer = await consoleTool(endpoint, ref, "issue_collaboration_key");
      if (!answer.ok) {
        process.stderr.write(`${answer.text}
`);
        return 1;
      }
      process.stdout.write(
        `Pairing key for ${name}: ${String(answer.structured.key)}
It works once, until ${String(answer.structured.expiresAt)}. Hand it to the person you mean to collaborate with;
they run /subcortex:collaborate-start with it. Nothing connects until both of you confirm in the SubCortex console.
`
      );
      return 0;
    }
    case "start": {
      const key = (rest.length === 1 && rest[0] === "-" ? await stdin() : rest.join(" ")).trim();
      if (!key) {
        process.stderr.write("Usage: subcortex collaborate start <key | ->\n");
        return 1;
      }
      const answer = await consoleTool(endpoint, ref, "redeem_collaboration_key", { key });
      if (!answer.ok) {
        process.stderr.write(`${answer.text}
`);
        return 1;
      }
      const made = answer.structured.collaboration;
      process.stdout.write(
        `Requested: ${name} asks to collaborate with ${describeCollaborator(made.other)}.
Nothing connects until you and ${made.other.accountName} both confirm in the SubCortex console. The request lapses at ${String(made.requestExpiresAt)}.
`
      );
      return 0;
    }
    case "list":
    case void 0: {
      const all = await collaborationsOf(endpoint, ref);
      process.stdout.write(all.length === 0 ? `${name} has no collaborations.
` : `${name}'s collaborations:
${all.map((item) => `  ${describeCollaboration(item)}
`).join("")}`);
      return 0;
    }
    case "end": {
      const who = rest.join(" ").trim();
      if (!who) {
        process.stderr.write("Usage: subcortex collaborate end <collaborator>\n");
        return 1;
      }
      const resolution = resolveCollaborator((await collaborationsOf(endpoint, ref)).filter((item) => item.state !== "ended"), who);
      if (resolution.kind === "none") {
        process.stderr.write(`${name} has no collaboration with "${who}". See: subcortex collaborate list
`);
        return 1;
      }
      if (resolution.kind === "ambiguous") {
        process.stderr.write(`More than one collaboration answers to "${who}", so none was ended. Name it by its id:
` + resolution.candidates.map((item) => `  ${describeCollaboration(item)}
`).join(""));
        return 1;
      }
      const answer = await consoleTool(endpoint, ref, "end_collaboration", { collaboration: resolution.collaboration.id });
      if (!answer.ok) {
        process.stderr.write(`${answer.text}
`);
        return 1;
      }
      process.stdout.write(`Ended: ${name} and ${describeCollaborator(resolution.collaboration.other)} no longer message each other.
`);
      return 0;
    }
    default:
      process.stderr.write("Usage: subcortex collaborate new | start <key | -> | list | end <collaborator>\n");
      return 1;
  }
}
function parseSend(args) {
  const rest = [...args];
  const to = rest.shift();
  let thread;
  const threadAt = rest.indexOf("--thread");
  if (threadAt !== -1) {
    thread = rest[threadAt + 1];
    rest.splice(threadAt, 2);
  }
  const fromStdin = rest.length === 1 && rest[0] === "-";
  return { to, text: fromStdin ? "" : rest.join(" "), thread, fromStdin };
}
async function readStdin() {
  const chunks = [];
  for await (const chunk of process.stdin) chunks.push(chunk);
  return Buffer.concat(chunks).toString("utf-8");
}
async function cmdInbox() {
  const pid = thisTab();
  const carrying = pid === null ? null : read(pid);
  if (!carrying?.brainAgentId) {
    process.stdout.write("This session is not carrying a brain, so nothing is addressed to it. Use `/subcortex use <brain>` first.\n");
    return 0;
  }
  const messages = drain(carrying.brainAgentId, carrying.pid);
  if (messages.length === 0) {
    process.stdout.write(`Nothing waiting for ${carrying.brainName ?? carrying.brainAgentId}.
`);
    return 0;
  }
  for (const message of messages) {
    process.stdout.write(`${heading(message)}
${message.body}

`);
  }
  return 0;
}
async function cmdDisconnect() {
  clearCredentials();
  process.stdout.write(
    "Forgot the credentials held on this machine.\nTo end the grant itself, disconnect this body in the SubCortex console.\n"
  );
  return 0;
}
async function main() {
  const [command, ...rest] = process.argv.slice(2);
  let code = 0;
  switch (command) {
    case "connect":
      code = await cmdConnect();
      break;
    case "status":
      code = await cmdStatus();
      break;
    case "use":
      code = await cmdUse(rest.join(" ").trim() || void 0);
      break;
    case "leave":
      code = await cmdLeave();
      break;
    case "send": {
      const parsed = parseSend(rest);
      const text = parsed.fromStdin ? await readStdin() : parsed.text;
      code = await cmdSend(parsed.to, text, { thread: parsed.thread });
      break;
    }
    case "collaborate":
      code = await cmdCollaborate(rest[0], rest.slice(1));
      break;
    case "inbox":
      code = await cmdInbox();
      break;
    case "disconnect":
      code = await cmdDisconnect();
      break;
    case "token": {
      process.stderr.write("There is no command that prints a credential.\n");
      code = 1;
      break;
    }
    default:
      process.stdout.write(
        "subcortex connect | use <brain> | leave | status | send <brain> [--thread <thread>] <message | -> | collaborate new | start <key> | list | end <collaborator> | inbox | disconnect\n"
      );
      code = command ? 1 : 0;
  }
  process.exit(code);
}
var invokedDirectly = process.argv[1]?.includes("cli");
if (invokedDirectly) {
  main().catch((error) => {
    process.stderr.write(`${error.message}
`);
    process.exit(1);
  });
}
export {
  cmdCollaborate,
  cmdConnect,
  cmdLeave,
  cmdSend,
  cmdStatus,
  cmdUse,
  parseSend
};
//# sourceMappingURL=cli.js.map