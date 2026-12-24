import type { KeybindingDefinition } from './types'
import { platformBindings } from './definitions-support'

export const KEYBINDING_DEFINITION_SIDEBAR_PAGES: readonly KeybindingDefinition[] = [
  {
    id: 'sidebar.page.bots',
    title: 'Show Bots',
    group: 'Global',
    scope: 'global',
    searchKeywords: ['shortcut', 'sidebar', 'bots', 'page'],
    defaultBindings: platformBindings(['Mod+Alt+1'])
  },
  {
    id: 'sidebar.page.people',
    title: 'Show People',
    group: 'Global',
    scope: 'global',
    searchKeywords: ['shortcut', 'sidebar', 'people', 'page'],
    defaultBindings: platformBindings(['Mod+Alt+2'])
  },
  {
    id: 'sidebar.page.groups',
    title: 'Show Groups',
    group: 'Global',
    scope: 'global',
    searchKeywords: ['shortcut', 'sidebar', 'groups', 'page'],
    defaultBindings: platformBindings(['Mod+Alt+3'])
  }
]
