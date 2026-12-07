#!/usr/bin/env node

// src/lib/hook-io.ts
async function readInput() {
  return new Promise((resolve, reject) => {
    let data = "";
    process.stdin.setEncoding("utf8");
    process.stdin.on("data", (chunk) => {
      data += chunk;
    });
    process.stdin.on("end", () => {
      try {
        resolve(JSON.parse(data));
      } catch {
        reject(new Error(`Failed to parse hook input: ${data.slice(0, 200)}`));
      }
    });
    process.stdin.on("error", reject);
  });
}
function writeOutput(output) {
  process.stdout.write(JSON.stringify(output));
}
function writeContext(context, eventName) {
  writeOutput({
    hookSpecificOutput: {
      hookEventName: eventName,
      additionalContext: context
    }
  });
}
function blockAction(reason) {
  process.stderr.write(reason);
  process.exit(2);
}
function allowAction() {
  process.exit(0);
}

export {
  readInput,
  writeContext,
  blockAction,
  allowAction
};
//# sourceMappingURL=chunk-PIVIVVZ3.js.map