export const PROFILE_CARD_THEME_DESIGNS = [
  'work',
  'research',
  'daily',
  'health',
  'workshop',
  'custom'
] as const

export const PROFILE_CARD_COLOUR_DESIGNS = [
  'ocean',
  'sky',
  'rose',
  'coral',
  'amber',
  'forest',
  'lavender',
  'graphite',
  'mint',
  'olive'
] as const

export const PROFILE_CARD_DESIGNS = [
  ...PROFILE_CARD_THEME_DESIGNS,
  ...PROFILE_CARD_COLOUR_DESIGNS
] as const

export type ProfileCardThemeDesign = (typeof PROFILE_CARD_THEME_DESIGNS)[number]
export type ProfileCardColourDesign = (typeof PROFILE_CARD_COLOUR_DESIGNS)[number]
export type ProfileCardDesign = (typeof PROFILE_CARD_DESIGNS)[number]

export const DEFAULT_PROFILE_CARD_DESIGN: ProfileCardDesign = 'work'

export const PROFILE_CARD_ICONS = [
  'briefcase',
  'leaf',
  'sun',
  'flask',
  'book',
  'microscope',
  'graduation',
  'pin',
  'star',
  'heart',
  'chat',
  'globe',
  'music',
  'camera',
  'code',
  'calendar',
  'rocket',
  'coffee'
] as const

export type ProfileCardIcon = (typeof PROFILE_CARD_ICONS)[number]

export const PROFILE_CARD_DESIGN_LABELS: Record<ProfileCardDesign, string> = {
  work: 'Work',
  research: 'Research',
  daily: 'Daily',
  health: 'Health',
  workshop: 'Workshop',
  custom: 'Custom',
  ocean: 'Ocean',
  sky: 'Sky',
  rose: 'Rose',
  coral: 'Coral',
  amber: 'Amber',
  forest: 'Forest',
  lavender: 'Lavender',
  graphite: 'Graphite',
  mint: 'Mint',
  olive: 'Olive'
}

export function isProfileCardDesign(value: unknown): value is ProfileCardDesign {
  return typeof value === 'string' && (PROFILE_CARD_DESIGNS as readonly string[]).includes(value)
}

export function isProfileCardThemeDesign(value: unknown): value is ProfileCardThemeDesign {
  return (
    typeof value === 'string' && (PROFILE_CARD_THEME_DESIGNS as readonly string[]).includes(value)
  )
}

export function isProfileCardColourDesign(value: unknown): value is ProfileCardColourDesign {
  return (
    typeof value === 'string' && (PROFILE_CARD_COLOUR_DESIGNS as readonly string[]).includes(value)
  )
}

export function isProfileCardIcon(value: unknown): value is ProfileCardIcon {
  return typeof value === 'string' && (PROFILE_CARD_ICONS as readonly string[]).includes(value)
}
