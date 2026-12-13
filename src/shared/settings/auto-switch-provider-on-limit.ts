export type AutoSwitchProviderOnLimitSettings = {
  /** On by default: automatically switch to another installed, signed-in provider when the current provider reaches its usage limit. */
  autoSwitchProviderOnLimit?: boolean
}

/** Whether automatic provider failover on usage limit is enabled (defaults to ON). */
export function isAutoSwitchProviderOnLimitEnabled(
  settings: Pick<AutoSwitchProviderOnLimitSettings, 'autoSwitchProviderOnLimit'> | null | undefined
): boolean {
  return settings?.autoSwitchProviderOnLimit !== false
}
