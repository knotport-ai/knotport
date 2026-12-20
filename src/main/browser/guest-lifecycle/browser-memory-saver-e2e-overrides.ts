import {
  BROWSER_MEMORY_SAVER_BUDGET_GRACE_MS,
  BROWSER_MEMORY_SAVER_PRESSURE_IDLE_MS,
  BROWSER_MEMORY_SAVER_REVISIT_DECAY_MS,
  getEffectiveBrowserMemorySaverMaxHiddenLive,
  type BrowserMemorySaverPolicy
} from '../../../shared/browser/guest-lifecycle/browser-memory-saver'
import { URGENT_HIDDEN_MS } from './browser-page-urgent-discard'

function isHeadlessE2E(): boolean {
  return process.env.KNOTPORT_E2E_HEADLESS === '1'
}

function readE2EMs(envKey: string, fallback: number, allowZero: boolean): number {
  if (!isHeadlessE2E()) {
    return fallback
  }
  const raw = process.env[envKey]
  if (raw === undefined || raw.trim() === '') {
    return fallback
  }
  const parsed = Number(raw)
  if (!Number.isFinite(parsed)) {
    return fallback
  }
  if (allowZero ? parsed < 0 : parsed <= 0) {
    return fallback
  }
  return Math.round(parsed)
}

export function applyBrowserMemorySaverE2EPolicy(
  policy: BrowserMemorySaverPolicy
): BrowserMemorySaverPolicy {
  if (!isHeadlessE2E()) {
    return policy
  }
  const idleMs = readE2EMs('KNOTPORT_E2E_BROWSER_MEMORY_SAVER_IDLE_MS', policy.idleMs, false)
  const rawMaxHidden = process.env.KNOTPORT_E2E_BROWSER_MEMORY_SAVER_MAX_HIDDEN_LIVE
  const maxHiddenLive =
    rawMaxHidden !== undefined && rawMaxHidden.trim() !== ''
      ? getEffectiveBrowserMemorySaverMaxHiddenLive(Number(rawMaxHidden))
      : policy.maxHiddenLive
  return { ...policy, idleMs, maxHiddenLive }
}

export function getEffectiveBudgetGraceMs(): number {
  return readE2EMs(
    'KNOTPORT_E2E_BROWSER_MEMORY_SAVER_BUDGET_GRACE_MS',
    BROWSER_MEMORY_SAVER_BUDGET_GRACE_MS,
    true
  )
}

export function getEffectiveUrgentHiddenMs(): number {
  return readE2EMs('KNOTPORT_E2E_BROWSER_MEMORY_SAVER_URGENT_HIDDEN_MS', URGENT_HIDDEN_MS, true)
}

export function getEffectivePressureIdleMs(): number {
  return readE2EMs(
    'KNOTPORT_E2E_BROWSER_MEMORY_SAVER_PRESSURE_IDLE_MS',
    BROWSER_MEMORY_SAVER_PRESSURE_IDLE_MS,
    true
  )
}

export function getEffectiveRevisitDecayMs(): number {
  return readE2EMs(
    'KNOTPORT_E2E_BROWSER_MEMORY_SAVER_REVISIT_DECAY_MS',
    BROWSER_MEMORY_SAVER_REVISIT_DECAY_MS,
    false
  )
}
