import { translate } from '@/i18n/i18n'
import type { Translate } from '@/i18n/use-translate'
import { searchKeywords } from '../search/settings-search-keywords'

export function getWorkersPerAgentTitle(t: Translate = translate): string {
  return t('auto.components.settings.OrchestrationPane.workersPerAgentTitle', 'Workers per account')
}

export function getWorkersPerAgentDescription(t: Translate = translate): string {
  return t(
    'auto.components.settings.OrchestrationPane.workersPerAgentDescription',
    'Set how many workers can run before others have to wait.'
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
