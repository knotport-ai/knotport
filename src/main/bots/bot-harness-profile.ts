// Which harness profile a bot session's launch renders its Tools and Rules with.
import { isHarnessProfile, type HarnessProfile } from '../../shared/harness/harness-profile'

/** The same variable `knotport skills get` reads, so a bot's guides and preamble agree. */
export const BOT_HARNESS_PROFILE_ENV = 'KNOTPORT_HARNESS_PROFILE'

/**
 * Bots render `guided` unless the owner starts Knotport with `KNOTPORT_HARNESS_PROFILE` set to
 * `frontier-native` (or `guided`); any other value is ignored. Read at every launch, so a session
 * that fails over to another provider or model is relaunched under the same rule. It never depends
 * on the provider or model, and it never changes a boundary rule.
 */
export function botSessionHarnessProfile(
  env: Readonly<Record<string, string | undefined>> = process.env
): HarnessProfile {
  const value = env[BOT_HARNESS_PROFILE_ENV]?.trim()
  return isHarnessProfile(value) ? value : 'guided'
}
