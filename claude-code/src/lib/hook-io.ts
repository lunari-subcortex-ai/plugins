/**
 * Hook I/O utilities — read stdin, write structured output.
 *
 * Claude Code hooks communicate via:
 *   - stdin: JSON event payload
 *   - stdout: JSON response (additionalContext, decisions, etc.)
 *   - stderr: error messages (shown to Claude on exit code 2)
 *   - exit code: 0 = allow, 2 = block
 */

export interface HookInput {
  session_id: string
  transcript_path: string
  cwd: string
  permission_mode: string
  hook_event_name: string
  // PreToolUse / PostToolUse
  tool_name?: string
  tool_input?: Record<string, unknown>
  tool_use_id?: string
  // PostToolUse
  tool_result?: unknown
  // UserPromptSubmit
  prompt?: string
  // SessionStart
  source?: string
}

export interface HookOutput {
  hookSpecificOutput?: {
    hookEventName: string
    additionalContext?: string
    permissionDecision?: 'allow' | 'deny' | 'ask' | 'defer'
    permissionDecisionReason?: string
    updatedInput?: Record<string, unknown>
    decision?: 'block' | 'allow'
    reason?: string
  }
}

export async function readInput(): Promise<HookInput> {
  return new Promise((resolve, reject) => {
    let data = ''
    process.stdin.setEncoding('utf8')
    process.stdin.on('data', (chunk) => { data += chunk })
    process.stdin.on('end', () => {
      try {
        resolve(JSON.parse(data))
      } catch {
        reject(new Error(`Failed to parse hook input: ${data.slice(0, 200)}`))
      }
    })
    process.stdin.on('error', reject)
  })
}

export function writeOutput(output: HookOutput): void {
  process.stdout.write(JSON.stringify(output))
}

export function writeContext(context: string, eventName: string): void {
  writeOutput({
    hookSpecificOutput: {
      hookEventName: eventName,
      additionalContext: context,
    },
  })
}

export function blockAction(reason: string): never {
  process.stderr.write(reason)
  process.exit(2)
}

export function allowAction(): void {
  process.exit(0)
}
