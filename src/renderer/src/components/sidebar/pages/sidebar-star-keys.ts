import { botSidebarEntryKey } from '@/components/bots/bot-sidebar-entry-keys'
import type { Bot } from '../../../../../shared/bot-types'
import type { BotGroup } from '../../../../../shared/bots/bot-group'
import {
  sidebarStarKey,
  type SidebarStarKey
} from '../../../../../shared/sidebar-list/sidebar-pages'

export const botStarKey = (bot: Pick<Bot, 'hostId' | 'id'>): SidebarStarKey =>
  sidebarStarKey('bot', botSidebarEntryKey(bot))
export const personStarKey = (contactId: string): SidebarStarKey =>
  sidebarStarKey('person', contactId)
export const groupStarKey = (conversationId: string): SidebarStarKey =>
  sidebarStarKey('group', conversationId)
export const roomStarKey = (group: Pick<BotGroup, 'hostId' | 'id'>): SidebarStarKey =>
  sidebarStarKey('group', botSidebarEntryKey(group))
