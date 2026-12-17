import type { Translate } from '@/i18n/use-translate'
import type { ResourcePool } from './remediation'

export function sourceLabel(t: Translate, pool: ResourcePool) {
  const label = {
    Native: t('settings.orchestration.sourceNative', 'Native'),
    Fallback: t('settings.orchestration.sourceFallback', 'Fallback'),
    Unavailable: t('settings.orchestration.sourceUnavailable', 'Unavailable'),
    Simulated: t('settings.orchestration.sourceSimulated', 'Simulated')
  }[pool.source ?? 'Simulated']
  return pool.telemetry?.stale
    ? t('settings.orchestration.stale', '{{label}} · Stale', { label })
    : label
}

export function levelLabel(t: Translate, level: string) {
  const levels = new Map([
    ['unknown', t('settings.orchestration.levelUnknown', 'unknown')],
    ['normal', t('settings.orchestration.levelNormal', 'normal')],
    ['warning', t('settings.orchestration.levelWarning', 'warning')],
    ['critical', t('settings.orchestration.levelCritical', 'critical')],
    ['nominal', t('settings.orchestration.levelNominal', 'nominal')],
    ['fair', t('settings.orchestration.levelFair', 'fair')],
    ['serious', t('settings.orchestration.levelSerious', 'serious')]
  ])
  return levels.get(level) ?? level
}
