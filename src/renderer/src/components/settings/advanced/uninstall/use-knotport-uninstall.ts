import { useCallback, useEffect, useRef, useState } from 'react'
import { toast } from 'sonner'
import type {
  KnotportUninstallFinishAction,
  KnotportUninstallPlan,
  KnotportUninstallRunStepArgs,
  KnotportUninstallStep
} from '../../../../../../shared/uninstall/knotport-uninstall-types'
import { createAsyncCache, useCachedState } from '@/hooks/use-cached-async'
import { useMountedRef } from '@/hooks/useMountedRef'
import { translate } from '@/i18n/i18n'
import {
  markKnotportUninstallStepFailed,
  mergeKnotportUninstallStepResult,
  runKnotportUninstallSteps,
  shouldRemoveHookScriptsAfterAgentRetry
} from './knotport-uninstall-plan-state'

const lastPlans = createAsyncCache<KnotportUninstallPlan | null>()

export type KnotportUninstallPhase = 'idle' | 'running' | 'done'

export type KnotportUninstallModel = {
  plan: KnotportUninstallPlan | null
  /** What an earlier visit found, to name while `plan` is being read. Never what gets removed. */
  lastPlan: KnotportUninstallPlan | null
  loadFailed: boolean
  phase: KnotportUninstallPhase
  runningStep: KnotportUninstallStep | null
  /** `step` or `step:id` keys with a retry in flight. */
  retrying: ReadonlySet<string>
  start: () => void
  retry: (args: KnotportUninstallRunStepArgs) => void
  reload: () => void
  finish: (action: KnotportUninstallFinishAction) => void
}

export function knotportUninstallRetryKey(step: KnotportUninstallStep, id?: string): string {
  return id ? `${step}:${id}` : step
}

const failureDetail = (): string =>
  translate('settings.uninstall.stepFailed', 'Knotport could not finish this step.')

/** Loads the plan on mount (the collapsed summary names every part) and drives the step runner. */
export function useKnotportUninstall(): KnotportUninstallModel {
  const mountedRef = useMountedRef()
  const [plan, setPlan] = useState<KnotportUninstallPlan | null>(null)
  const [lastPlan, setLastPlan] = useCachedState(lastPlans, { host: 'local' }, null)
  const [loadFailed, setLoadFailed] = useState(false)
  const [phase, setPhase] = useState<KnotportUninstallPhase>('idle')
  const [runningStep, setRunningStep] = useState<KnotportUninstallStep | null>(null)
  const [retrying, setRetrying] = useState<ReadonlySet<string>>(() => new Set())
  const planRef = useRef<KnotportUninstallPlan | null>(null)

  const applyPlan = useCallback((next: KnotportUninstallPlan): void => {
    planRef.current = next
    setPlan(next)
  }, [])

  const reload = useCallback((): void => {
    setLoadFailed(false)
    window.api.knotportUninstall.getPlan().then(
      (next) => {
        setLastPlan(next)
        if (mountedRef.current) {
          applyPlan(next)
        }
      },
      (error) => {
        console.error('[uninstall] failed to read the uninstall plan:', error)
        if (mountedRef.current) {
          setLoadFailed(true)
        }
      }
    )
  }, [applyPlan, mountedRef, setLastPlan])

  useEffect(() => {
    reload()
  }, [reload])

  const start = useCallback((): void => {
    const initial = planRef.current
    if (!initial || phase !== 'idle') {
      return
    }
    setPhase('running')
    setLastPlan(null)
    void runKnotportUninstallSteps(
      initial,
      (args) => window.api.knotportUninstall.runStep(args),
      failureDetail(),
      (next, step) => {
        if (mountedRef.current) {
          applyPlan(next)
          setRunningStep(step)
        }
      }
    ).then(() => {
      if (mountedRef.current) {
        setPhase('done')
      }
    })
  }, [applyPlan, mountedRef, phase, setLastPlan])

  const retry = useCallback(
    (args: KnotportUninstallRunStepArgs): void => {
      const run = (stepArgs: KnotportUninstallRunStepArgs): void => {
        const keys = stepArgs.only?.map((id) => knotportUninstallRetryKey(stepArgs.step, id)) ?? [
          knotportUninstallRetryKey(stepArgs.step)
        ]
        setRetrying((prev) => new Set([...prev, ...keys]))
        const fold = (update: (current: KnotportUninstallPlan) => KnotportUninstallPlan): void => {
          if (mountedRef.current && planRef.current) {
            // Into the latest plan, since retries can finish out of order.
            applyPlan(update(planRef.current))
          }
        }
        window.api.knotportUninstall
          .runStep(stepArgs)
          .then(
            (next) => {
              fold((current) => mergeKnotportUninstallStepResult(current, next, stepArgs))
              // The run kept the scripts for the agent that failed; now nothing uses them.
              if (
                stepArgs.step === 'agent-hooks' &&
                mountedRef.current &&
                planRef.current &&
                shouldRemoveHookScriptsAfterAgentRetry(planRef.current)
              ) {
                run({ step: 'hook-scripts' })
              }
            },
            (error) => {
              console.error(`[uninstall] retry of ${stepArgs.step} failed:`, error)
              fold((current) => markKnotportUninstallStepFailed(current, stepArgs, failureDetail()))
            }
          )
          .finally(() => {
            if (mountedRef.current) {
              setRetrying((prev) => new Set([...prev].filter((key) => !keys.includes(key))))
            }
          })
      }
      run(args)
    },
    [applyPlan, mountedRef]
  )

  const finish = useCallback((action: KnotportUninstallFinishAction): void => {
    window.api.knotportUninstall.finish(action).catch((error) => {
      console.error(`[uninstall] finish(${action}) failed:`, error)
      toast.error(translate('settings.uninstall.finishFailed', 'Knotport could not do that.'))
    })
  }, [])

  return { plan, lastPlan, loadFailed, phase, runningStep, retrying, start, retry, reload, finish }
}
