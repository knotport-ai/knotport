import { translate } from '@/i18n/i18n'
import type { Translate } from '@/i18n/use-translate'
import { searchKeywords } from '../search/settings-search-keywords'

export function getWorkersPerAgentTitle(t: Translate = translate): string {
  return t(
    'auto.components.settings.OrchestrationPane.workersPerAgentTitle',
    'Workers per agent at once'
  )
}

export function getWorkersPerAgentDescription(t: Translate = translate): string {
  return t(
    'auto.components.settings.OrchestrationPane.workersPerAgentDescription',
    "How many workers one agent's account runs at the same time. More starts wait in line and begin as running workers finish, so a burst of workers can't use up the account's quota or hit its rate limit."
  )
}

export function getWorkersPerAgentSearchKeywords(): string[] {
  return searchKeywords([
    { key: 'auto.components.settings.orchestration.search.741dfc03fa', fallback: 'worker' },
    {
      key: 'auto.components.settings.OrchestrationPane.workersPerAgentKeywordLimit',
      fallback: 'limit'
    },
    {
      key: 'auto.components.settings.OrchestrationPane.workersPerAgentKeywordQuota',
      fallback: 'quota'
    }
  ])
}
