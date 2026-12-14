// Every workspace activation, a reselect of the open one included, for views that end when the user
// goes anywhere (a store diff misses a reselect, which changes nothing).
type ActivationSource = 'startup' | undefined
const listeners = new Set<(source: ActivationSource) => void>()

export function onWorkspaceActivation(listener: (source: ActivationSource) => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export function signalWorkspaceActivation(source?: ActivationSource): void {
  for (const listener of listeners) {
    listener(source)
  }
}
