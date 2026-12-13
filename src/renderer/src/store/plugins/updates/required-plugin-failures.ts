import { create } from 'zustand'

export const useRequiredPluginFailures = create<{ pluginKeys: readonly string[] }>(() => ({
  pluginKeys: []
}))

// Legacy Plugins settings surface was removed; never toast or route users to a removed Plugins pane.
export function ensureRequiredPluginFailuresWatched(): void {}
