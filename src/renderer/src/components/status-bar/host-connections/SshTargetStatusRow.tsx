import { runWithFinally } from '@/lib/run-with-finally'
import { useCallback, useState } from 'react'
import { Loader2 } from 'lucide-react'
import { toast } from 'sonner'
import { toastSshConnectFailure } from '@/ssh/ssh-connect-failure-toast'
import { translate } from '@/i18n/i18n'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import { useMountedRef } from '@/hooks/useMountedRef'
import { useAppStore } from '../../../store/index'
import { STATUS_LABELS, statusColor } from '../../settings/ssh/targets/SshTargetCard'
import { formatSshUserFacingError } from '../../settings/ssh/targets/ssh-user-facing-error'
import { canConnectSshStatus } from '@/ssh/ssh-connection-recoverability'
import { sshConnectVerb } from '@/ssh/ssh-connect-verb'
import {
  beginSshConnect,
  endSshConnect,
  isSshConnectInFlight,
  useSshConnectInFlight
} from '@/ssh/ssh-connect-in-flight'
import type { SshConnectionStatus } from '../../../../../shared/remote-runtime/ssh/ssh-types'
import {
  STATUS_POPOVER_INLINE_ACTION,
  STATUS_POPOVER_ROW_SUBTITLE,
  STATUS_POPOVER_ROW_TITLE,
  STATUS_POPOVER_TWO_LINE_ROW
} from '../popover/status-popover-parts'

export async function connectSshTargetFromStatusMenu(targetId: string): Promise<void> {
  if (isSshConnectInFlight(targetId)) {
    return
  }
  beginSshConnect(targetId)
  try {
    await window.api.ssh.connect({ targetId })
    useAppStore.getState().recordFeatureInteraction('ssh')
  } catch (err) {
    toastSshConnectFailure(
      targetId,
      err,
      translate('auto.components.status.bar.SshStatusSegment.2c29e2de68', 'Connection failed')
    )
  } finally {
    endSshConnect(targetId)
  }
}

export function SshTargetStatusRow({
  targetId,
  label,
  status
}: {
  targetId: string
  label: string
  status: SshConnectionStatus
}): React.JSX.Element {
  const t = useTranslate()
  const [busy, setBusy] = useState(false)
  const mountedRef = useMountedRef()
  const recordFeatureInteraction = useAppStore((s) => s.recordFeatureInteraction)
  // Share pending connects across surfaces until main broadcasts connecting, so duplicate attempts stay disabled.
  const connectInFlight = useSshConnectInFlight(targetId)

  const handleConnect = useCallback(async () => {
    setBusy(true)
    await runWithFinally(
      () => connectSshTargetFromStatusMenu(targetId),
      () => {
        if (mountedRef.current) {
          setBusy(false)
        }
      }
    )
  }, [mountedRef, targetId])

  const handleDisconnect = useCallback(async () => {
    setBusy(true)
    try {
      await window.api.ssh.disconnect({ targetId })
      recordFeatureInteraction('ssh')
    } catch (err) {
      toast.error(
        err instanceof Error
          ? formatSshUserFacingError(err.message)
          : translate('auto.components.status.bar.SshStatusSegment.bf07aee59e', 'Disconnect failed')
      )
    }
    if (mountedRef.current) {
      setBusy(false)
    }
  }, [mountedRef, recordFeatureInteraction, targetId])

  return (
    <div className={STATUS_POPOVER_TWO_LINE_ROW}>
      <span className={`size-1.5 shrink-0 rounded-full ${statusColor(status)}`} />
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        <div className={STATUS_POPOVER_ROW_TITLE}>{label}</div>
        <div className={STATUS_POPOVER_ROW_SUBTITLE}>
          <span>{t('auto.components.status.bar.SshTargetStatusRow.sshHost', 'SSH Host')}</span>
          <span aria-hidden="true">·</span>
          <span className="truncate" title={STATUS_LABELS[status]}>
            {STATUS_LABELS[status]}
          </span>
        </div>
      </div>
      {busy || connectInFlight ? (
        <Loader2 className="size-3 shrink-0 animate-spin text-muted-foreground" />
      ) : canConnectSshStatus(status) ? (
        <button
          type="button"
          onClick={() => void handleConnect()}
          className={cn(STATUS_POPOVER_INLINE_ACTION, 'text-foreground')}
        >
          {sshConnectVerb(status, t)}
        </button>
      ) : status === 'connected' ? (
        <button
          type="button"
          onClick={() => void handleDisconnect()}
          className={STATUS_POPOVER_INLINE_ACTION}
        >
          {t('auto.components.status.bar.SshStatusSegment.59b553e2aa', 'Disconnect')}
        </button>
      ) : null}
    </div>
  )
}
