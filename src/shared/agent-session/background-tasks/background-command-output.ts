// One background command's output, as the host that keeps the chat's journal finds and reads it.
// The output file always comes from the journal, never from a client.

export const BACKGROUND_COMMAND_OUTPUT_METHOD = 'agentSession.backgroundCommandOutput'
/** Bytes read from the end of an output file per request. */
export const BACKGROUND_COMMAND_OUTPUT_TAIL_BYTES = 64 * 1024
/** Lines a terminal that follows the output starts with. */
const FOLLOW_LINES = 200

export type BackgroundCommandOutput = {
  /** The journal names a background task with this id. */
  found: boolean
  /** The command the agent ran, from the call that started it. */
  command: string | null
  /** Where the provider writes the output; null when it named none. */
  outputFile: string | null
  /** The output's end with terminal escapes removed; empty until something is written. */
  text: string
  /** Earlier output exists before `text`. */
  truncated: boolean
  /** A shell command that follows the output file in a terminal on the host. */
  follow: string | null
}

export const NO_BACKGROUND_COMMAND_OUTPUT: BackgroundCommandOutput = {
  found: false,
  command: null,
  outputFile: null,
  text: '',
  truncated: false,
  follow: null
}

// Claude's reply to a backgrounded Bash call names the file it writes to.
const OUTPUT_FILE_NOTE = /Output is being written to:\s*(\S+)/

/** The output file a backgrounding call's reply names, or null. */
export function backgroundOutputFileFromReply(reply: string): string | null {
  const path = OUTPUT_FILE_NOTE.exec(reply)?.[1]?.replace(/[.,;]+$/, '')
  return path && (path.startsWith('/') || /^[A-Za-z]:[\\/]/.test(path)) ? path : null
}

// CSI and OSC sequences, then any other two-byte escape.
const TERMINAL_ESCAPES =
  // oxlint-disable-next-line no-control-regex -- terminal output is stripped of its control bytes
  /\u001b\[[0-?]*[ -/]*[@-~]|\u001b\][^\u0007\u001b]*(?:\u0007|\u001b\\)|\u001b[@-_]/g

/** Output as a terminal would leave it on screen: escapes gone and a carriage return overwriting its line. */
export function plainTerminalOutput(raw: string): string {
  return raw
    .replace(TERMINAL_ESCAPES, '')
    .replace(/\r\n/g, '\n')
    .split('\n')
    .map((line) => line.slice(line.lastIndexOf('\r') + 1))
    .join('\n')
}

/** The end of an output file: a read that started mid-file drops its first partial line. */
export function backgroundOutputTail(
  bytes: Uint8Array,
  startedMidFile: boolean
): { text: string; truncated: boolean } {
  let text = new TextDecoder('utf-8').decode(bytes)
  if (startedMidFile) {
    const firstBreak = text.indexOf('\n')
    text = firstBreak === -1 ? '' : text.slice(firstBreak + 1)
  }
  return { text: plainTerminalOutput(text).replace(/\n+$/, ''), truncated: startedMidFile }
}

/** A command that prints the file's end and keeps following it, quoted for the host's shell;
 *  null for a path that cannot be quoted safely there. */
export function followBackgroundOutputCommand(file: string, platform: string): string | null {
  // oxlint-disable-next-line no-control-regex -- a control byte cannot be quoted on a command line
  if (/[\u0000-\u001f]/.test(file)) {
    return null
  }
  if (platform === 'win32') {
    // Run through powershell so cmd and PowerShell terminals read it alike; inside its double
    // quotes these characters would be expanded or end the string.
    if (/["$`%]/.test(file)) {
      return null
    }
    return `powershell -NoProfile -Command "Get-Content -LiteralPath '${file.replaceAll("'", "''")}' -Tail ${FOLLOW_LINES} -Wait"`
  }
  return `tail -n ${FOLLOW_LINES} -F -- '${file.replaceAll("'", `'\\''`)}'`
}
