import type { Translate } from '@/i18n/use-translate'
import type { GovernorState } from '../../../../../shared/orchestration/scheduler'

export function governorCopy(t: Translate, state: GovernorState) {
  const mode = {
    static: t('settings.orchestration.modeStatic', 'static'),
    adaptive: t('settings.orchestration.modeAdaptive', 'adaptive')
  }[state.policyMode]
  const pressure = {
    off: t('settings.orchestration.pressureOff', 'Disabled'),
    unknown: t('settings.orchestration.pressureUnknown', 'Unavailable'),
    steady: t('settings.orchestration.pressureSteady', 'Stable'),
    pressure: t('settings.orchestration.pressurePressure', 'Under pressure'),
    urgent: t('settings.orchestration.pressureUrgent', 'Urgent'),
    headroom: t('settings.orchestration.pressureHeadroom', 'Headroom available')
  }[state.pressureState]
  const reason = {
    waiting: t('settings.orchestration.reasonWaiting', 'Waiting for fresh telemetry'),
    serious: t('settings.orchestration.reasonSerious', 'Serious thermal pressure'),
    critical: t('settings.orchestration.reasonCritical', 'Critical thermal pressure'),
    memoryCritical: t('settings.orchestration.reasonMemoryCritical', 'Critical memory pressure'),
    lowPower: t('settings.orchestration.reasonLowPower', 'Low Power Mode'),
    memory: t('settings.orchestration.reasonMemory', 'Memory or swap pressure'),
    cpu: t('settings.orchestration.reasonCpu', 'High CPU load'),
    battery: t('settings.orchestration.reasonBattery', 'Battery power'),
    headroom: t('settings.orchestration.reasonHeadroom', 'Sustained headroom'),
    incomplete: t('settings.orchestration.reasonIncomplete', 'Incomplete telemetry'),
    steady: t('settings.orchestration.reasonSteady', 'Within target range'),
    fixed: t('settings.orchestration.reasonFixed', 'Fixed worker limit'),
    maximum: t('settings.orchestration.reasonMaximum', 'At configured maximum'),
    idle: t('settings.orchestration.reasonIdle', 'No queued workers')
  }[state.lastDecisionReason]
  const badge = t('settings.orchestration.badge', '{{limit}}/{{max}} slots · {{mode}}', {
    limit: state.effectiveLimit,
    max: state.configuredMax,
    mode
  })
  const detail = t('settings.orchestration.detail', '{{badge}} · {{queued}} queued', {
    badge,
    queued: state.queueDepth
  })
  const decision = t('settings.orchestration.decision', '{{pressure}} · {{reason}}', {
    pressure,
    reason
  })
  const status =
    state.holdRemainingMs > 0
      ? t('settings.orchestration.hold', '{{decision}} · {{seconds}}s remaining', {
          decision,
          seconds: Math.ceil(state.holdRemainingMs / 1000)
        })
      : decision
  return { badge, detail, status, reason }
}
