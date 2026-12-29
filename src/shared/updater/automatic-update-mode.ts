export const AUTOMATIC_UPDATE_MODES = ['off', 'notify', 'auto'] as const

export type AutomaticUpdateMode = (typeof AUTOMATIC_UPDATE_MODES)[number]

export type UpdateGlobalSettings = {
  /** Days a release must be public before Knotport offers it; absent/0 offers releases immediately. */
  updateDelayDays?: number
  automaticUpdateMode?: AutomaticUpdateMode
  automaticUpdates?: boolean
  /** Whether Knotport checks for updates to installed agent CLIs; absent/true enables checks. */
  checkAgentCliUpdates?: boolean
}

function isAutomaticUpdateMode(value: unknown): value is AutomaticUpdateMode {
  return value === 'off' || value === 'notify' || value === 'auto'
}

export function normalizeAutomaticUpdateMode(
  mode: unknown,
  legacyAutomaticUpdates?: boolean,
  unsetMode: AutomaticUpdateMode = 'notify'
): AutomaticUpdateMode {
  if (!isAutomaticUpdateMode(mode)) {
    if (typeof legacyAutomaticUpdates !== 'boolean') {
      return unsetMode
    }
    return legacyAutomaticUpdates ? 'auto' : 'notify'
  }
  // Older builds only write the boolean. It can turn installing off, but it never outranks an
  // explicit choice not to install.
  return mode === 'auto' && legacyAutomaticUpdates === false ? 'notify' : mode
}

/**
 * The saved choice, for both the updater and Settings. Someone who never chose gets updates
 * installed for them only where `installsInBackground` says the running app may update itself.
 */
export function resolveAutomaticUpdateMode(
  settings:
    | {
        automaticUpdateMode?: unknown
        automaticUpdates?: boolean
      }
    | null
    | undefined,
  installsInBackground: boolean
): AutomaticUpdateMode {
  return normalizeAutomaticUpdateMode(
    settings?.automaticUpdateMode,
    settings?.automaticUpdates,
    installsInBackground ? 'auto' : 'notify'
  )
}

export function automaticUpdateSettingsForMode(mode: AutomaticUpdateMode): {
  automaticUpdateMode: AutomaticUpdateMode
  automaticUpdates: boolean
} {
  return {
    automaticUpdateMode: mode,
    automaticUpdates: mode === 'auto'
  }
}
