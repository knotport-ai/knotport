import { useEffect, useRef, useState } from 'react'
import { toast } from 'sonner'
import { useTranslate } from '@/i18n/use-translate'
import { describeLoadFailure } from '@/lib/errors/describe-load-failure'
import type {
  WorkspaceCleanupPreview,
  WorkspaceCleanupPreviewRow
} from '../../../../../shared/workspace-cleanup/workspace-cleanup-run'
import { newRemovals } from './workspace-cleanup-preview-matches'
import type { WorkspaceCleanupRuleChangeRequest } from './workspace-cleanup-rule-change-dialog'
import { workspaceCleanupRowKey } from './workspace-cleanup-workspace-line'

type RunNow = { ownerKey: string } & (
  | { phase: 'checking' | 'running' }
  | { phase: 'confirming'; request: WorkspaceCleanupRuleChangeRequest }
)

/**
 * Run rules now. The host is asked what its rules match first: they run at once only if that is what
 * the page already shows, and otherwise only once the workspaces they would delete have been reviewed.
 */
export function useWorkspaceCleanupRunNow({
  ownerKey,
  preview,
  readPreview,
  runRules,
  keepWorkspaces
}: {
  ownerKey: string
  /** What the page shows as matching now, or null while it shows nothing certain. */
  preview: WorkspaceCleanupPreview | null
  readPreview: () => Promise<WorkspaceCleanupPreview>
  runRules: () => Promise<void>
  /** Pins workspaces so no rule deletes them; false when one could not be. */
  keepWorkspaces: (rows: WorkspaceCleanupPreviewRow[]) => Promise<boolean>
}): {
  phase: 'checking' | 'running' | null
  /** Set while the workspaces about to be deleted wait for a yes. */
  confirming: WorkspaceCleanupRuleChangeRequest | null
  start: () => Promise<void>
  confirm: (keep: WorkspaceCleanupPreviewRow[]) => Promise<void>
  cancel: () => void
} {
  const t = useTranslate()
  const [state, setState] = useState<RunNow | null>(null)
  const shown = state?.ownerKey === ownerKey ? state : null
  // The host this page is open on, until it shows another or closes.
  const openOwner = useRef<string | null>(null)
  useEffect(() => {
    openOwner.current = ownerKey
    return () => {
      openOwner.current = null
      setState(null)
    }
  }, [ownerKey])

  // A run goes on after the page moves to another host, but no longer speaks for what it shows.
  const show = (next: RunNow | null): void => {
    if (openOwner.current === ownerKey) {
      setState(next)
    }
  }
  const review = (rows: WorkspaceCleanupPreviewRow[]): void =>
    show({ ownerKey, phase: 'confirming', request: { kind: 'run-now', ruleTitle: '', rows } })

  const reportFailure = (description: string): void => {
    toast.error(t('components.settings.workspaceCleanup.runFailed', "Couldn't run cleanup."), {
      description
    })
  }

  /** Null when the host could not say, which leaves everything as it is. */
  const readRemovals = async (): Promise<WorkspaceCleanupPreview | null> => {
    try {
      return await readPreview()
    } catch (error) {
      reportFailure(
        describeLoadFailure(
          error,
          t('emptyState.settings.cleanupPreviewNoun', 'cleanup preview'),
          t
        ).description
      )
      return null
    }
  }

  const run = async (): Promise<void> => {
    show({ ownerKey, phase: 'running' })
    await runRules()
    show(null)
  }

  const start = async (): Promise<void> => {
    if (shown) {
      return
    }
    show({ ownerKey, phase: 'checking' })
    const fresh = await readRemovals()
    if (!fresh) {
      show(null)
      return
    }
    if (newRemovals(fresh, preview).length === 0) {
      await run()
      return
    }
    const rows = newRemovals(fresh, null)
    if (openOwner.current !== ownerKey) {
      // Nobody is here to review them, so they stay.
      reportFailure(
        t(
          'components.settings.workspaceCleanup.rules.matchesCount',
          'Matches {{count}} workspaces now',
          { count: rows.length, defaultValue_one: 'Matches 1 workspace now' }
        )
      )
      return
    }
    review(rows)
  }

  const confirm = async (keep: WorkspaceCleanupPreviewRow[]): Promise<void> => {
    if (shown?.phase !== 'confirming') {
      return
    }
    // The dialog can stay open a while: another workspace may have come to match since.
    const fresh = await readRemovals()
    if (!fresh || openOwner.current !== ownerKey) {
      return
    }
    const rows = newRemovals(fresh, null)
    const listed = new Set(shown.request.rows.map(workspaceCleanupRowKey))
    if (rows.some((row) => !listed.has(workspaceCleanupRowKey(row)))) {
      review(rows)
      return
    }
    if (await keepWorkspaces(keep)) {
      await run()
    }
  }

  return {
    phase: shown && shown.phase !== 'confirming' ? shown.phase : null,
    confirming: shown?.phase === 'confirming' ? shown.request : null,
    start,
    confirm,
    cancel: () => show(null)
  }
}
