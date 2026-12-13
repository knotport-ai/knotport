import { createNonSecureContextUuid } from '../../identifiers/non-secure-context-uuid'

/** A project's generated picture: a DiceBear Icons seed made at random when the project is added, never
 *  from its name, so a rename keeps it; `icon` is the one picked from the style's grid, else the seed's. */
export type RepoPicture = { seed: string; icon?: string }

const MAX_SEED_LENGTH = 128
const ICON_NAME_PATTERN = /^[A-Za-z][A-Za-z0-9]{0,39}$/

export function newRepoPicture(): RepoPicture {
  return { seed: createNonSecureContextUuid() }
}

/** A stored or sent picture, or undefined when it is not one; an unknown icon name draws the seed's own. */
export function sanitizeRepoPicture(value: unknown): RepoPicture | undefined {
  if (!value || typeof value !== 'object' || !('seed' in value)) {
    return undefined
  }
  const { seed } = value
  if (typeof seed !== 'string' || seed.length === 0 || seed.length > MAX_SEED_LENGTH) {
    return undefined
  }
  const icon = 'icon' in value ? value.icon : undefined
  return typeof icon === 'string' && ICON_NAME_PATTERN.test(icon) ? { seed, icon } : { seed }
}
