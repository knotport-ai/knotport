import type { PersistedTopLevelView } from './ui-chrome-types'

const TOP_LEVEL_VIEW_LOOKUP: Record<PersistedTopLevelView, true> = {
  terminal: true,
  settings: true,
  tasks: true,
  activity: true,
  automations: true,
  space: true,
  skills: true,
  plugins: true,
  artifacts: true,
  mobile: true
}

export function isTopLevelView(value: unknown): value is PersistedTopLevelView {
  // Reject inherited prototype keys from corrupt sidecars or they can blank the main surface.
  return typeof value === 'string' && Object.hasOwn(TOP_LEVEL_VIEW_LOOKUP, value)
}
