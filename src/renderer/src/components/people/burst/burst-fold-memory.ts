// Remembers which bursts the reader opened or closed, while the window is open.

const MAX_REMEMBERED = 500
const choices = new Map<string, boolean>()

/** True when the reader opened it, false when they closed it, undefined when they never chose. */
export function rememberedExpansion(burstId: string): boolean | undefined {
  return choices.get(burstId)
}

export function rememberExpansion(burstId: string, expanded: boolean): void {
  choices.delete(burstId)
  choices.set(burstId, expanded)
  if (choices.size > MAX_REMEMBERED) {
    choices.delete(choices.keys().next().value!)
  }
}

export function forgetExpansions(): void {
  choices.clear()
}
