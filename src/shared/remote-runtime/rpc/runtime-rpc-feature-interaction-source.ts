export const KNOTPORT_RUNTIME_RPC_FEATURE_INTERACTION_SOURCE_KEY =
  '__knotportFeatureInteractionSource'

export const KNOTPORT_RUNTIME_RPC_BROWSER_UI_SOURCE = 'browser-pane-ui'

export function withBrowserPaneUiRuntimeRpcSource(value: unknown): unknown {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    return {
      [KNOTPORT_RUNTIME_RPC_FEATURE_INTERACTION_SOURCE_KEY]: KNOTPORT_RUNTIME_RPC_BROWSER_UI_SOURCE
    }
  }
  return {
    ...value,
    [KNOTPORT_RUNTIME_RPC_FEATURE_INTERACTION_SOURCE_KEY]: KNOTPORT_RUNTIME_RPC_BROWSER_UI_SOURCE
  }
}

export function isBrowserPaneUiRuntimeRpcParams(value: unknown): boolean {
  return (
    value !== null &&
    typeof value === 'object' &&
    !Array.isArray(value) &&
    (value as Record<string, unknown>)[KNOTPORT_RUNTIME_RPC_FEATURE_INTERACTION_SOURCE_KEY] ===
      KNOTPORT_RUNTIME_RPC_BROWSER_UI_SOURCE
  )
}
