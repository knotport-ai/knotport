import { pluginDevWatchConfirmFor } from '../plugins/dev-watch/plugin-dev-watch-approval'
import { RuntimeClientError } from '../runtime/connection/types'

/** True once the owner said yes: with `--yes`, or at the terminal. False when they said no. */
export async function ownerConfirms(
  flags: Map<string, string | boolean>,
  json: boolean,
  question: string
): Promise<boolean> {
  if (flags.get('yes') === true) {
    return true
  }
  const confirm = pluginDevWatchConfirmFor(json)
  if (!confirm) {
    throw new RuntimeClientError(
      'confirmation_required',
      `${question}\nNothing was changed. Add --yes to go ahead.`
    )
  }
  if (await confirm(`${question} [y/N] `)) {
    return true
  }
  console.log('Cancelled; nothing changed.')
  process.exitCode = 1
  return false
}
