import { Bot, UserRound, Users } from '@/components/icons/motion-line-icons'
import type { Translate } from '@/i18n/use-translate'
import type { KeybindingActionId } from '../../../../../shared/keybindings/types'
import { SIDEBAR_PAGES, type SidebarPage } from '../../../../../shared/sidebar-list/sidebar-pages'

type SidebarPageDetails = {
  id: SidebarPage
  icon: typeof Bot
  shortcut: KeybindingActionId
  label: (t: Translate) => string
}

const DETAILS: Record<SidebarPage, Omit<SidebarPageDetails, 'id'>> = {
  bots: { icon: Bot, shortcut: 'sidebar.page.bots', label: (t) => t('bots.section.title', 'Bots') },
  people: {
    icon: UserRound,
    shortcut: 'sidebar.page.people',
    label: (t) => t('people.section.title', 'People')
  },
  groups: {
    icon: Users,
    shortcut: 'sidebar.page.groups',
    label: (t) => t('sidebar.groups.title', 'Groups')
  }
}

export const SIDEBAR_PAGE_DETAILS: readonly SidebarPageDetails[] = SIDEBAR_PAGES.map((id) => ({
  id,
  ...DETAILS[id]
}))

export const sidebarPageTabId = (page: SidebarPage): string => `sidebar-page-tab-${page}`
export const sidebarPagePanelId = (page: SidebarPage): string => `sidebar-page-${page}`
