// The bots every profile gets once, ready to use: made on the host without a first-run interview, so
// their SOUL.md is written once from here and never by first-run rules.
import type { Bot } from '../bot-types'
import { DEFAULT_CHIEF_OF_STAFF_CONFIG, type BotChiefOfStaffConfig } from './chief-of-staff-policy'
import {
  CHIEF_OF_STAFF_DEFAULT_NAME,
  CHIEF_OF_STAFF_HEARTBEAT_MD,
  CHIEF_OF_STAFF_SOUL_MD,
  CHIEF_OF_STAFF_TEMPLATE_ID
} from './chief-of-staff-template'

// The seed ledger from earlier builds used this key, including when the owner deleted it.
export const SUPERAGENT_DEFAULT_ID = 'tomorrow'
export type DefaultBotId = typeof SUPERAGENT_DEFAULT_ID | 'ask-anything' | 'remember-anything'

export function isRemovedDemoBotPresetId(
  id: string | undefined
): id is 'ask-anything' | 'remember-anything' {
  return id === 'ask-anything' || id === 'remember-anything'
}

export type DefaultBot = {
  id: typeof SUPERAGENT_DEFAULT_ID
  /** The same in every interface language; its home folder is named from it. */
  name: string
  /** The full SOUL.md. */
  soul: string
  /** Chief-of-Staff configuration when this built-in bot acts as the owner's Chief of Staff. */
  chiefOfStaff?: BotChiefOfStaffConfig
  /** Initial HEARTBEAT.md written into the bot's home directory on first creation. */
  heartbeat?: string
  /** Built-in template id recorded as the bot's origin. */
  originTemplateId?: string
  /** Initialize read-only Unified Context Layer connector permissions when available. */
  defaultReadConnectors?: boolean
}

const SUPERAGENT: DefaultBot = {
  id: SUPERAGENT_DEFAULT_ID,
  name: CHIEF_OF_STAFF_DEFAULT_NAME,
  soul: CHIEF_OF_STAFF_SOUL_MD,
  chiefOfStaff: DEFAULT_CHIEF_OF_STAFF_CONFIG,
  heartbeat: CHIEF_OF_STAFF_HEARTBEAT_MD,
  originTemplateId: CHIEF_OF_STAFF_TEMPLATE_ID,
  defaultReadConnectors: true
}

export function isDefaultSuperagent(bot: Pick<Bot, 'hostId' | 'defaultPresetId'>): boolean {
  return bot.hostId === 'local' && bot.defaultPresetId === SUPERAGENT_DEFAULT_ID
}

export const DEFAULT_BOTS: readonly DefaultBot[] = [SUPERAGENT]
