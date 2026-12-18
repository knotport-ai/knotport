// Only the visible workspace in this renderer can yield the inspector.
let reveal: (() => void) | undefined

export function onYieldedInspectorRequest(handler: () => void): () => void {
  reveal = handler
  return () => {
    if (reveal === handler) {
      reveal = undefined
    }
  }
}

export function requestYieldedInspector(): boolean {
  if (!reveal) {
    return false
  }
  reveal()
  return true
}
