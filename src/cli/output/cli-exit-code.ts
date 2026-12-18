import { cliErrorCode } from './cli-error'

const PLUGIN_EXIT_CODES: Readonly<Record<string, number>> = {
  plugin_invalid: 2,
  approval_required: 3,
  approval_stale: 3
}

/** `knotport verify` exits 2 when it refuses to score, so scripts can tell a refusal from a failing verdict. */
const VERIFY_EXIT_CODES: Readonly<Record<string, number>> = {
  verifier_refused: 2
}

/** `knotport plugin` exit codes are a stable contract so scripts can tell "invalid" and "ask a human" apart from failure. */
export function cliErrorExitCode(error: unknown, commandPath: readonly string[]): number {
  const code = cliErrorCode(error)
  if (!code) {
    return 1
  }
  if (commandPath[0] === 'plugin') {
    return PLUGIN_EXIT_CODES[code] ?? 1
  }
  return commandPath[0] === 'verify' ? (VERIFY_EXIT_CODES[code] ?? 1) : 1
}
