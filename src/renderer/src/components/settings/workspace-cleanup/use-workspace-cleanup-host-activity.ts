import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { toast } from 'sonner'
import { createAsyncCache, useCachedState } from '@/hooks/use-cached-async'
import { useMountedRef } from '@/hooks/useMountedRef'
import { useTranslate } from '@/i18n/use-translate'
import { describeLoadFailure } from '@/lib/errors/describe-load-failure'
import { callRuntimeRpc } from '@/runtime/rpc/calls/runtime-rpc-call'
import {
  runtimeTargetEnvironmentId,
  runtimeTargetForOwnerEnvironment
} from '@/runtime/rpc/targets/runtime-client-target'
import { onWorkspaceCleanupRunFinished } from '@/components/workspace-cleanup/events/workspace-cleanup-run-finished-window-event'
import type { RuntimeClientTarget } from '../../../../../shared/remote-runtime/host-catalog/runtime-client-target'
import { hasRuntimeRpcErrorCode } from '../../../../../shared/remote-runtime/rpc/runtime-rpc-error-code'
import { errorMessage } from '../../../../../shared/errors/error-message'
import {
  hasEnabledWorkspaceCleanupRule,
  type WorkspaceCleanupRules
} from '../../../../../shared/workspace-cleanup/workspace-cleanup-policy'
import { serializeWorkspaceCleanupRulesForHost } from './use-workspace-cleanup-host-rules'
import { matchedRules } from './workspace-cleanup-preview-matches'
import type { WorkspaceCleanupRuleKey } from './workspace-cleanup-rule-keys'
import type {
  WorkspaceCleanupPreview,
  WorkspaceCleanupReport
} from '../../../../../shared/workspace-cleanup/workspace-cleanup-run'

// The host reads Git state for every workspace before it answers; matches the CLI's wait.
const EVALUATE_TIMEOUT_MS = 10 * 60 * 1000
const REPORT_TIMEOUT_MS = 30_000

export type WorkspaceCleanupHostReport =
  | { state: 'loading' }
  | { state: 'unsupported' }
  | { state: 'error'; message: string }
  /** `readAt` is when the report was read; relative times are shown as of then. */
  | { state: 'ready'; report: WorkspaceCleanupReport; readAt: number }

const LOADING: WorkspaceCleanupHostReport = { state: 'loading' }

export const hostReports = createAsyncCache<WorkspaceCleanupHostReport>()
/** What each host's rules matched when last asked. Workspaces come and go, so it only holds space. */
export const lastPreviews = createAsyncCache<WorkspaceCleanupPreview | null>()

/** Whether `preview` speaks for the workspaces as they are now. `idle`: no rule is on to match any. */
export type WorkspaceCleanupPreviewStatus = 'idle' | 'checking' | 'verified' | 'failed'

/** What the selected host's runner did and would do now; refreshed when it finishes a run. */
export function useWorkspaceCleanupHostActivity(
  owner: RuntimeClientTarget,
  rules: WorkspaceCleanupRules | null,
  supportsBotWorkspaces = true
): {
  hostReport: WorkspaceCleanupHostReport
  /** What the host's current rules match now: read in this visit, or null. */
  preview: WorkspaceCleanupPreview | null
  previewStatus: WorkspaceCleanupPreviewStatus
  /**
   * While `checking`: the rules that matched something last time, to hold their lines' space. What they
   * matched may be long gone, so it is not handed out.
   */
  awaitingRules: ReadonlySet<WorkspaceCleanupRuleKey> | undefined
  /** Asks the host again. Rejects when it cannot say; `previewStatus` tells the page either way. */
  readPreview: () => Promise<WorkspaceCleanupPreview>
  /** Checks again after a failure. */
  retryPreview: () => void
  /** Has the host apply its rules now, and says so when it could not. */
  runRules: () => Promise<void>
  previewRules: (rules: WorkspaceCleanupRules) => Promise<WorkspaceCleanupPreview>
  /** Makes a preview of rules that were just saved the page's matches, instead of scanning them again. */
  adoptPreview: (rules: WorkspaceCleanupRules, preview: WorkspaceCleanupPreview) => void
  /** Reads the runner's report again, leaving what the rules match as it is. */
  reloadActivity: () => void
  /** That read again is on its way. */
  activityRereading: boolean
} {
  const t = useTranslate()
  const environmentId = runtimeTargetEnvironmentId(owner)
  const ownerKey = environmentId ?? 'local'
  const rulesKey = rules ? JSON.stringify(rules) : null
  const anyRuleOn = rules ? hasEnabledWorkspaceCleanupRule(rules) : false
  const [hostReport, setHostReport] = useCachedState(hostReports, { host: ownerKey }, LOADING)
  const [lastPreview, setLastPreview] = useCachedState(lastPreviews, { host: ownerKey }, null)
  // What the host last answered in this visit, and to which question; no preview when it could not say.
  const [answer, setAnswer] = useState<{
    ownerKey: string
    rulesKey: string
    revision: number
    preview: WorkspaceCleanupPreview | null
  } | null>(null)
  // Only the latest question's answer counts: an older one can come back last with what is now gone.
  const asked = useRef(0)
  const mountedRef = useMountedRef()
  const [revision, setRevision] = useState(0)
  // A Try again on the report reads it alone; a new revision would scan the workspaces again too.
  const [reportRead, setReportRead] = useState(0)
  const [rereadingReport, setRereadingReport] = useState(false)

  useEffect(
    () =>
      onWorkspaceCleanupRunFinished((detail) => {
        if ((detail.environmentId ?? 'local') === ownerKey) {
          setRevision((value) => value + 1)
        }
      }),
    [ownerKey]
  )

  useEffect(() => {
    // Read once the rules are in: their arrival would otherwise read the report a second time.
    if (!rulesKey) {
      return
    }
    let current = true
    const target = runtimeTargetForOwnerEnvironment(environmentId)
    void callRuntimeRpc<WorkspaceCleanupReport>(target, 'workspaceCleanup.report', undefined, {
      timeoutMs: REPORT_TIMEOUT_MS
    }).then(
      (report) => {
        if (current) {
          setRereadingReport(false)
          setHostReport({ state: 'ready', report, readAt: Date.now() })
        }
      },
      (error: unknown) => {
        if (current) {
          setRereadingReport(false)
          setHostReport(
            hasRuntimeRpcErrorCode(error, 'method_not_found')
              ? { state: 'unsupported' }
              : { state: 'error', message: errorMessage(error) }
          )
        }
      }
    )
    return () => {
      current = false
    }
    // A rule change reschedules the next run, so the report is read again with the rules.
  }, [environmentId, rulesKey, revision, reportRead, setHostReport])

  const current =
    answer?.ownerKey === ownerKey && answer.rulesKey === rulesKey && answer.revision === revision
      ? answer
      : null
  const previewStatus: WorkspaceCleanupPreviewStatus = !anyRuleOn
    ? 'idle'
    : !current
      ? 'checking'
      : current.preview
        ? 'verified'
        : 'failed'

  const awaitingRules = useMemo(
    () => (previewStatus === 'checking' ? matchedRules(lastPreview) : undefined),
    [previewStatus, lastPreview]
  )

  const readPreview = useCallback(async (): Promise<WorkspaceCleanupPreview> => {
    const question = ++asked.current
    const record = (preview: WorkspaceCleanupPreview | null): void => {
      if (!rulesKey || !mountedRef.current || question !== asked.current) {
        return
      }
      setAnswer({ ownerKey, rulesKey, revision, preview })
      if (preview) {
        setLastPreview(preview)
      }
    }
    try {
      const preview = await callRuntimeRpc<WorkspaceCleanupPreview>(
        runtimeTargetForOwnerEnvironment(environmentId),
        'workspaceCleanup.preview',
        {},
        { timeoutMs: EVALUATE_TIMEOUT_MS }
      )
      record(preview)
      return preview
    } catch (error) {
      console.warn('[workspace-cleanup] preview failed', error)
      record(null)
      throw error
    }
  }, [environmentId, mountedRef, ownerKey, rulesKey, revision, setLastPreview])

  // A rule change already previewed its rules before saving them.
  useEffect(() => {
    if (previewStatus === 'checking') {
      // The page shows the failure and offers to try again.
      void readPreview().catch(() => undefined)
    }
  }, [previewStatus, readPreview])

  const runRules = useCallback(async () => {
    try {
      await callRuntimeRpc(
        owner,
        'workspaceCleanup.runNow',
        { trigger: 'run-now' },
        {
          timeoutMs: EVALUATE_TIMEOUT_MS
        }
      )
    } catch (error) {
      toast.error(t('components.settings.workspaceCleanup.runFailed', "Couldn't run cleanup."), {
        description: describeLoadFailure(
          error,
          t('emptyState.settings.activityNoun', 'activity'),
          t
        ).description
      })
    }
    // The host's finished-run event refreshes the report and the matches.
  }, [owner, t])

  const previewRules = useCallback(
    (nextRules: WorkspaceCleanupRules): Promise<WorkspaceCleanupPreview> =>
      callRuntimeRpc<WorkspaceCleanupPreview>(
        owner,
        'workspaceCleanup.preview',
        { rules: serializeWorkspaceCleanupRulesForHost(nextRules, supportsBotWorkspaces) },
        { timeoutMs: EVALUATE_TIMEOUT_MS }
      ),
    [owner, supportsBotWorkspaces]
  )

  return {
    hostReport,
    preview: anyRuleOn && current ? current.preview : null,
    previewStatus,
    awaitingRules,
    readPreview,
    retryPreview: () => setAnswer(null),
    runRules,
    previewRules,
    adoptPreview: (savedRules, preview) => {
      asked.current += 1
      setAnswer({ ownerKey, rulesKey: JSON.stringify(savedRules), revision, preview })
      setLastPreview(preview)
    },
    reloadActivity: () => {
      setRereadingReport(true)
      setReportRead((value) => value + 1)
    },
    activityRereading: rereadingReport
  }
}
