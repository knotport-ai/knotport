import { useSyncExternalStore } from 'react'
import { recomputeOn } from '@/lib/recompute-on'
import type { Bot } from '../../../../shared/bot-types'
import { isChiefOfStaffBot } from '../../../../shared/bots/chief-of-staff-policy'
import type { WorktreeStatus } from '../../../../shared/worktree/row-display/worktree-status-rollup'

export const CHIEF_OF_STAFF_AVATAR_STATES = ['idle', 'working', 'needs-you', 'done'] as const
export type ChiefOfStaffAvatarState = (typeof CHIEF_OF_STAFF_AVATAR_STATES)[number]

export type ChiefOfStaffAvatarFrame = {
  src: string
  /** Keep crisp nearest-neighbor scaling (`image-rendering: pixelated`) for pixel-art sprites. */
  pixelated: boolean
  state: ChiefOfStaffAvatarState
  /** Optional custom CSS ring or indicator class for the reactive state. */
  accentClass?: string
}

export type ChiefOfStaffAvatarProvider = (input: {
  bot: Pick<Bot, 'id' | 'name'> & Partial<Pick<Bot, 'chiefOfStaff'>>
  state: ChiefOfStaffAvatarState
}) => ChiefOfStaffAvatarFrame | null

function encodeSvgDataUri(svg: string): string {
  return `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`
}

/**
 * Default 16x16 anime pixel-cartoon placeholder sprite for Tomorrow across Grokbot-style reactive states.
 * Replaced cleanly via `registerChiefOfStaffAvatarProvider` once final character artwork is selected.
 */
function buildDefaultPixelSprite(state: ChiefOfStaffAvatarState): string {
  const palette: Record<
    ChiefOfStaffAvatarState,
    { bg: string; hair: string; band: string; eye: string; cheek: string; accent: string }
  > = {
    idle: {
      bg: '#1c1f33',
      hair: '#4f46e5',
      band: '#a5b4fc',
      eye: '#1e1b4b',
      cheek: '#f9a8d4',
      accent: '#818cf8'
    },
    working: {
      bg: '#0f2336',
      hair: '#0284c7',
      band: '#38bdf8',
      eye: '#082f49',
      cheek: '#7dd3fc',
      accent: '#22d3ee'
    },
    'needs-you': {
      bg: '#2f1d0e',
      hair: '#d97706',
      band: '#fbbf24',
      eye: '#451a03',
      cheek: '#fdba74',
      accent: '#f59e0b'
    },
    done: {
      bg: '#102920',
      hair: '#059669',
      band: '#6ee7b7',
      eye: '#064e3b',
      cheek: '#a7f3d0',
      accent: '#34d399'
    }
  }
  const c = palette[state]

  // Eyes and mouth vary per reactive state (calm idle, focused working visor, alert needs-you, happy done).
  const facePixels =
    state === 'done'
      ? [
          `<rect x="5" y="7" width="1" height="1" fill="${c.eye}"/>`,
          `<rect x="6" y="6" width="1" height="1" fill="${c.eye}"/>`,
          `<rect x="9" y="6" width="1" height="1" fill="${c.eye}"/>`,
          `<rect x="10" y="7" width="1" height="1" fill="${c.eye}"/>`,
          `<rect x="7" y="10" width="2" height="1" fill="#be185d"/>`,
          `<rect x="12" y="2" width="1" height="1" fill="${c.accent}"/>`,
          `<rect x="13" y="3" width="1" height="1" fill="${c.accent}"/>`,
          `<rect x="14" y="2" width="1" height="1" fill="${c.accent}"/>`
        ]
      : state === 'working'
        ? [
            `<rect x="4" y="7" width="3" height="2" fill="${c.accent}"/>`,
            `<rect x="9" y="7" width="3" height="2" fill="${c.accent}"/>`,
            `<rect x="5" y="7" width="1" height="1" fill="#ffffff"/>`,
            `<rect x="10" y="7" width="1" height="1" fill="#ffffff"/>`,
            `<rect x="7" y="10" width="2" height="1" fill="${c.eye}"/>`,
            `<rect x="13" y="2" width="1" height="1" fill="${c.accent}"/>`,
            `<rect x="14" y="3" width="1" height="1" fill="#ffffff"/>`
          ]
        : state === 'needs-you'
          ? [
              `<rect x="5" y="7" width="2" height="2" fill="${c.eye}"/>`,
              `<rect x="9" y="7" width="2" height="2" fill="${c.eye}"/>`,
              `<rect x="5" y="7" width="1" height="1" fill="#ffffff"/>`,
              `<rect x="9" y="7" width="1" height="1" fill="#ffffff"/>`,
              `<rect x="7" y="10" width="2" height="1" fill="${c.eye}"/>`,
              // Small pixel exclamation indicator in top-right corner
              `<rect x="13" y="1" width="1" height="3" fill="${c.accent}"/>`,
              `<rect x="13" y="5" width="1" height="1" fill="${c.accent}"/>`
            ]
          : [
              `<rect x="5" y="7" width="2" height="2" fill="${c.eye}"/>`,
              `<rect x="9" y="7" width="2" height="2" fill="${c.eye}"/>`,
              `<rect x="5" y="7" width="1" height="1" fill="#ffffff"/>`,
              `<rect x="9" y="7" width="1" height="1" fill="#ffffff"/>`,
              `<rect x="7" y="10" width="2" height="1" fill="#9d174d"/>`
            ]

  const svg = [
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16" shape-rendering="crispEdges">',
    `<rect width="16" height="16" fill="${c.bg}"/>`,
    // Anime hair silhouette
    `<rect x="3" y="2" width="10" height="3" fill="${c.hair}"/>`,
    `<rect x="2" y="4" width="12" height="6" fill="${c.hair}"/>`,
    `<rect x="3" y="10" width="2" height="2" fill="${c.hair}"/>`,
    `<rect x="11" y="10" width="2" height="2" fill="${c.hair}"/>`,
    // Headband / Chief-of-Staff insignia
    `<rect x="3" y="4" width="10" height="1" fill="${c.band}"/>`,
    `<rect x="7" y="3" width="2" height="2" fill="${c.accent}"/>`,
    // Face
    `<rect x="4" y="6" width="8" height="6" fill="#fde6d2"/>`,
    // Cheeks
    `<rect x="4" y="9" width="1" height="1" fill="${c.cheek}"/>`,
    `<rect x="11" y="9" width="1" height="1" fill="${c.cheek}"/>`,
    // Collar / jacket shoulders
    `<rect x="4" y="12" width="8" height="4" fill="#1e293b"/>`,
    `<rect x="7" y="12" width="2" height="3" fill="${c.band}"/>`,
    ...facePixels,
    '</svg>'
  ].join('')

  return encodeSvgDataUri(svg)
}

export const DEFAULT_CHIEF_OF_STAFF_SPRITES: Readonly<Record<ChiefOfStaffAvatarState, string>> = {
  idle: buildDefaultPixelSprite('idle'),
  working: buildDefaultPixelSprite('working'),
  'needs-you': buildDefaultPixelSprite('needs-you'),
  done: buildDefaultPixelSprite('done')
}

const DEFAULT_PROVIDER: ChiefOfStaffAvatarProvider = ({ state }) => ({
  src: DEFAULT_CHIEF_OF_STAFF_SPRITES[state],
  pixelated: true,
  state
})

let customProvider: ChiefOfStaffAvatarProvider | null = null
let providerVersion = 0
const listeners = new Set<() => void>()

function emitChange(): void {
  providerVersion += 1
  for (const listener of listeners) {
    listener()
  }
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

function getVersion(): number {
  return providerVersion
}

/** Registers a pluggable anime pixel-cartoon avatar provider for Chief-of-Staff bots (e.g. Tomorrow). */
export function registerChiefOfStaffAvatarProvider(
  provider: ChiefOfStaffAvatarProvider | null
): void {
  customProvider = provider
  emitChange()
}

export function resetChiefOfStaffAvatarProvider(): void {
  customProvider = null
  emitChange()
}

export function mapWorktreeStatusToCosAvatarState(
  status: WorktreeStatus | null | undefined,
  moving = false
): ChiefOfStaffAvatarState {
  if (status === 'permission' || status === 'failed' || status === 'interrupted') {
    return 'needs-you'
  }
  if (status === 'working' || status === 'monitoring' || moving) {
    return 'working'
  }
  if (status === 'done') {
    return 'done'
  }
  return 'idle'
}

export function resolveChiefOfStaffAvatar(
  bot: Pick<Bot, 'id' | 'name'> & Partial<Pick<Bot, 'chiefOfStaff'>>,
  state: ChiefOfStaffAvatarState
): ChiefOfStaffAvatarFrame | null {
  if (!isChiefOfStaffBot(bot)) {
    return null
  }
  return customProvider?.({ bot, state }) ?? DEFAULT_PROVIDER({ bot, state })
}

/** Reactive React hook returning the pluggable avatar frame (custom provider or fallback sprite). */
export function useChiefOfStaffAvatar(
  bot: Pick<Bot, 'id' | 'name'> & Partial<Pick<Bot, 'chiefOfStaff'>>,
  state: ChiefOfStaffAvatarState
): ChiefOfStaffAvatarFrame | null {
  const version = useSyncExternalStore(subscribe, getVersion, getVersion)
  return recomputeOn([version], () => resolveChiefOfStaffAvatar(bot, state))
}

/** Reactive React hook returning only a custom pluggable override when registered; null uses Dawn Puff SVG. */
export function useChiefOfStaffAvatarOverride(
  bot: Pick<Bot, 'id' | 'name'> & Partial<Pick<Bot, 'chiefOfStaff'>>,
  state: ChiefOfStaffAvatarState
): ChiefOfStaffAvatarFrame | null {
  const version = useSyncExternalStore(subscribe, getVersion, getVersion)
  return recomputeOn([version], () => {
    if (!isChiefOfStaffBot(bot) || !customProvider) {
      return null
    }
    return customProvider({ bot, state })
  })
}
