import type { GroupRailSenderRole } from './group-message-rail-items'

export type GroupRailHueName =
  | 'self'
  | 'bot'
  | 'blue'
  | 'terracotta'
  | 'sage'
  | 'violet'
  | 'rose'
  | 'cyan'
  | 'amber'

export type GroupRailSenderColor = {
  hueIndex: number | null
  name: GroupRailHueName
  tickIdleClass: string
  tickActiveClass: string
  dotClass: string
}

const SELF_COLOR: GroupRailSenderColor = {
  hueIndex: null,
  name: 'self',
  tickIdleClass: 'bg-foreground/75',
  tickActiveClass: 'bg-foreground',
  dotClass: 'bg-foreground'
}

const BOT_COLOR: GroupRailSenderColor = {
  hueIndex: null,
  name: 'bot',
  tickIdleClass:
    'bg-muted-foreground/65 group-hover/rail:bg-muted-foreground group-has-focus-visible/rail:bg-muted-foreground group-data-[state=open]/rail:bg-muted-foreground group-data-list-open/rail:bg-muted-foreground',
  tickActiveClass: 'bg-muted-foreground',
  dotClass: 'bg-muted-foreground'
}

export const GROUP_RAIL_MEMBER_PALETTE: readonly GroupRailSenderColor[] = [
  {
    hueIndex: 0,
    name: 'blue',
    tickIdleClass:
      'bg-group-rail-hue-0/75 group-hover/rail:bg-group-rail-hue-0 group-has-focus-visible/rail:bg-group-rail-hue-0 group-data-[state=open]/rail:bg-group-rail-hue-0 group-data-list-open/rail:bg-group-rail-hue-0',
    tickActiveClass: 'bg-group-rail-hue-0',
    dotClass: 'bg-group-rail-hue-0'
  },
  {
    hueIndex: 1,
    name: 'terracotta',
    tickIdleClass:
      'bg-group-rail-hue-1/75 group-hover/rail:bg-group-rail-hue-1 group-has-focus-visible/rail:bg-group-rail-hue-1 group-data-[state=open]/rail:bg-group-rail-hue-1 group-data-list-open/rail:bg-group-rail-hue-1',
    tickActiveClass: 'bg-group-rail-hue-1',
    dotClass: 'bg-group-rail-hue-1'
  },
  {
    hueIndex: 2,
    name: 'sage',
    tickIdleClass:
      'bg-group-rail-hue-2/75 group-hover/rail:bg-group-rail-hue-2 group-has-focus-visible/rail:bg-group-rail-hue-2 group-data-[state=open]/rail:bg-group-rail-hue-2 group-data-list-open/rail:bg-group-rail-hue-2',
    tickActiveClass: 'bg-group-rail-hue-2',
    dotClass: 'bg-group-rail-hue-2'
  },
  {
    hueIndex: 3,
    name: 'violet',
    tickIdleClass:
      'bg-group-rail-hue-3/75 group-hover/rail:bg-group-rail-hue-3 group-has-focus-visible/rail:bg-group-rail-hue-3 group-data-[state=open]/rail:bg-group-rail-hue-3 group-data-list-open/rail:bg-group-rail-hue-3',
    tickActiveClass: 'bg-group-rail-hue-3',
    dotClass: 'bg-group-rail-hue-3'
  },
  {
    hueIndex: 4,
    name: 'rose',
    tickIdleClass:
      'bg-group-rail-hue-4/75 group-hover/rail:bg-group-rail-hue-4 group-has-focus-visible/rail:bg-group-rail-hue-4 group-data-[state=open]/rail:bg-group-rail-hue-4 group-data-list-open/rail:bg-group-rail-hue-4',
    tickActiveClass: 'bg-group-rail-hue-4',
    dotClass: 'bg-group-rail-hue-4'
  },
  {
    hueIndex: 5,
    name: 'cyan',
    tickIdleClass:
      'bg-group-rail-hue-5/75 group-hover/rail:bg-group-rail-hue-5 group-has-focus-visible/rail:bg-group-rail-hue-5 group-data-[state=open]/rail:bg-group-rail-hue-5 group-data-list-open/rail:bg-group-rail-hue-5',
    tickActiveClass: 'bg-group-rail-hue-5',
    dotClass: 'bg-group-rail-hue-5'
  },
  {
    hueIndex: 6,
    name: 'amber',
    tickIdleClass:
      'bg-group-rail-hue-6/75 group-hover/rail:bg-group-rail-hue-6 group-has-focus-visible/rail:bg-group-rail-hue-6 group-data-[state=open]/rail:bg-group-rail-hue-6 group-data-list-open/rail:bg-group-rail-hue-6',
    tickActiveClass: 'bg-group-rail-hue-6',
    dotClass: 'bg-group-rail-hue-6'
  }
] as const

/** The palette's hues as name text, by `hueIndex`. */
const SENDER_NAME_CLASSES = [
  'text-group-sender-name-0',
  'text-group-sender-name-1',
  'text-group-sender-name-2',
  'text-group-sender-name-3',
  'text-group-sender-name-4',
  'text-group-sender-name-5',
  'text-group-sender-name-6'
] as const

/** FNV-1a 32-bit hash for deterministic per-sender hue assignment. */
export function hashGroupSenderId(senderId: string): number {
  let hash = 0x811c9dc5
  for (let index = 0; index < senderId.length; index += 1) {
    hash ^= senderId.charCodeAt(index)
    hash = Math.imul(hash, 0x01000193)
  }
  return hash >>> 0
}

export function hashGroupSenderHueIndex(senderId: string): number {
  return hashGroupSenderId(senderId) % GROUP_RAIL_MEMBER_PALETTE.length
}

/** Assign deterministic per-sender rail colors with collision avoidance across active members. */
export function buildGroupSenderColorMap(
  senders: readonly { senderId: string; senderRole: GroupRailSenderRole }[]
): ReadonlyMap<string, GroupRailSenderColor> {
  const map = new Map<string, GroupRailSenderColor>()
  const memberIds = new Set<string>()
  for (const sender of senders) {
    if (sender.senderRole === 'self') {
      map.set(sender.senderId, SELF_COLOR)
    } else if (sender.senderRole === 'bot') {
      if (!map.has(sender.senderId)) {
        map.set(sender.senderId, BOT_COLOR)
      }
    } else {
      memberIds.add(sender.senderId)
    }
  }

  const sortedMembers = Array.from(memberIds).sort()
  const usedIndices = new Set<number>()
  const paletteLength = GROUP_RAIL_MEMBER_PALETTE.length

  for (const senderId of sortedMembers) {
    const preferred = hashGroupSenderHueIndex(senderId)
    let chosen = preferred
    for (let offset = 0; offset < paletteLength; offset += 1) {
      const candidate = (preferred + offset) % paletteLength
      if (!usedIndices.has(candidate)) {
        chosen = candidate
        usedIndices.add(candidate)
        break
      }
    }
    map.set(senderId, GROUP_RAIL_MEMBER_PALETTE[chosen]!)
  }

  return map
}

export function getGroupSenderColor(
  senderId: string,
  senderRole: GroupRailSenderRole,
  colorMap?: ReadonlyMap<string, GroupRailSenderColor>
): GroupRailSenderColor {
  if (senderRole === 'self') {
    return SELF_COLOR
  }
  const mapped = colorMap?.get(senderId)
  if (mapped) {
    return mapped
  }
  if (senderRole === 'bot') {
    return BOT_COLOR
  }
  return GROUP_RAIL_MEMBER_PALETTE[hashGroupSenderHueIndex(senderId)]!
}

/** Name text colors for senders known only by name, as in a forwarded record. Nothing there marks a
 *  bot, so every sender takes a hue. */
export function buildSenderNameClasses(names: readonly string[]): ReadonlyMap<string, string> {
  const colors = buildGroupSenderColorMap(
    names.map((name) => ({ senderId: name, senderRole: 'member' }))
  )
  return new Map(
    Array.from(colors, ([name, color]) => [name, SENDER_NAME_CLASSES[color.hueIndex ?? 0]!])
  )
}
