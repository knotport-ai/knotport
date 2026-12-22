import React, { useCallback, useEffect, useState } from 'react'
import { toast } from 'sonner'
import { useConfirmationDialog } from '@/components/dismiss/confirmation/confirmation-dialog-context'
import { useTranslate } from '@/i18n/use-translate'
import { callRuntimeRpc } from '@/runtime/rpc/calls/runtime-rpc-call'
import { errorMessage } from '../../../../../shared/errors/error-message'
import type {
  ContextConnectConnectorResult,
  ContextConnectionSummary,
  ContextConnectorId,
  WriteApprovalRequest
} from '../../../../../shared/context-adapters/types'
import type { SettingsHostScope } from '../host-scope/settings-host-scope'
import {
  ConnectContextAdapterDialog,
  type ConnectConnectorDialogSubmission
} from './ConnectContextAdapterDialog'
import { connectorDisplayName, UnifiedContextConnectorsView } from './UnifiedContextConnectorsView'

export {
  UnifiedContextConnectorsView,
  type UnifiedContextConnectorsViewProps
} from './UnifiedContextConnectorsView'
export {
  ConnectContextAdapterDialog,
  type ConnectConnectorDialogSubmission,
  type ConnectContextAdapterDialogProps
} from './ConnectContextAdapterDialog'

type ConnectDialogState = {
  connectorId: ContextConnectorId
  oauthAvailable: boolean
  hint: string | null
  oauthNotice: string | null
  error: string | null
  submitting: boolean
  startingOAuth: boolean
}

export function UnifiedContextConnectorsSection({
  hostScope,
  connectorDetails
}: {
  hostScope: SettingsHostScope
  connectorDetails?: Partial<Record<ContextConnectorId, React.ReactNode>>
}): React.JSX.Element {
  const t = useTranslate()
  const confirm = useConfirmationDialog()
  const [connections, setConnections] = useState<ContextConnectionSummary[]>([])
  const [pendingApprovals, setPendingApprovals] = useState<WriteApprovalRequest[]>([])
  const [connectingConnectorId, setConnectingConnectorId] = useState<ContextConnectorId | null>(
    null
  )
  const [connectDialog, setConnectDialog] = useState<ConnectDialogState | null>(null)
  const [syncingKey, setSyncingKey] = useState<string | null>(null)
  const [disconnectingKey, setDisconnectingKey] = useState<string | null>(null)
  const [resolvingApprovalId, setResolvingApprovalId] = useState<string | null>(null)

  const refresh = useCallback(async () => {
    try {
      const [connectionsRes, approvalsRes] = await Promise.all([
        callRuntimeRpc<{ connections: ContextConnectionSummary[] }>(
          hostScope.target,
          'contextAdapters.listConnections',
          {}
        ),
        callRuntimeRpc<{ approvals: WriteApprovalRequest[] }>(
          hostScope.target,
          'contextAdapters.listPendingApprovals',
          {}
        ).catch(() => ({ approvals: [] as WriteApprovalRequest[] }))
      ])
      setConnections(connectionsRes.connections ?? [])
      setPendingApprovals(approvalsRes.approvals ?? [])
    } catch {
      // Older or unavailable host runtime: show default unconnected list quietly.
    }
  }, [hostScope.target])

  useEffect(() => {
    if (!hostScope.available) {
      return
    }
    void refresh()
  }, [hostScope.available, refresh])

  const notifyConnected = (
    connectorId: ContextConnectorId,
    result: Extract<ContextConnectConnectorResult, { status: 'connected' }>
  ): void => {
    const name = result.connection.displayName || connectorDisplayName(connectorId)
    toast.success(t('settings.contextConnectors.connectSuccess', '{{name}} connected', { name }))
    if (result.syncWarning) {
      toast.warning(result.syncWarning)
    }
  }

  const handleConnect = (connectorId: ContextConnectorId): void => {
    setConnectingConnectorId(connectorId)
    void callRuntimeRpc<ContextConnectConnectorResult>(
      hostScope.target,
      'contextAdapters.connectConnector',
      { connectorId, mode: 'auto' }
    )
      .then((result) => {
        if (result.status === 'connected') {
          notifyConnected(connectorId, result)
          return refresh()
        }
        if (result.status === 'needs_credentials') {
          setConnectDialog({
            connectorId,
            oauthAvailable: result.oauthAvailable,
            hint: result.reason,
            oauthNotice: null,
            error: null,
            submitting: false,
            startingOAuth: false
          })
          return undefined
        }
        setConnectDialog({
          connectorId,
          oauthAvailable: true,
          hint: null,
          oauthNotice: result.reason,
          error: null,
          submitting: false,
          startingOAuth: false
        })
        return undefined
      })
      .catch((error: unknown) => {
        toast.error(errorMessage(error))
      })
      .finally(() => {
        setConnectingConnectorId((current) => (current === connectorId ? null : current))
      })
  }

  const handleDialogSubmit = (submission: ConnectConnectorDialogSubmission): void => {
    setConnectDialog((current) =>
      current ? { ...current, submitting: true, error: null } : current
    )
    void callRuntimeRpc<ContextConnectConnectorResult>(
      hostScope.target,
      'contextAdapters.connectConnector',
      {
        connectorId: submission.connectorId,
        mode: 'token',
        ...(submission.accessToken ? { accessToken: submission.accessToken } : {}),
        ...(submission.refreshToken ? { refreshToken: submission.refreshToken } : {}),
        ...(submission.accountLabel ? { accountLabel: submission.accountLabel } : {}),
        ...(submission.nodePath ? { nodePath: submission.nodePath } : {})
      }
    )
      .then((result) => {
        if (result.status === 'connected') {
          setConnectDialog(null)
          notifyConnected(submission.connectorId, result)
          return refresh()
        }
        setConnectDialog((current) =>
          current ? { ...current, submitting: false, error: result.reason } : current
        )
        return undefined
      })
      .catch((error: unknown) => {
        setConnectDialog((current) =>
          current ? { ...current, submitting: false, error: errorMessage(error) } : current
        )
      })
  }

  const handleStartOAuth = (connectorId: ContextConnectorId): void => {
    setConnectDialog((current) =>
      current ? { ...current, startingOAuth: true, error: null } : current
    )
    void callRuntimeRpc<ContextConnectConnectorResult>(
      hostScope.target,
      'contextAdapters.connectConnector',
      { connectorId, mode: 'oauth' }
    )
      .then((result) => {
        if (result.status === 'connected') {
          setConnectDialog(null)
          notifyConnected(connectorId, result)
          return refresh()
        }
        if (result.status === 'oauth_started') {
          setConnectDialog((current) =>
            current ? { ...current, startingOAuth: false, oauthNotice: result.reason } : current
          )
          return undefined
        }
        setConnectDialog((current) =>
          current ? { ...current, startingOAuth: false, error: result.reason } : current
        )
        return undefined
      })
      .catch((error: unknown) => {
        setConnectDialog((current) =>
          current ? { ...current, startingOAuth: false, error: errorMessage(error) } : current
        )
      })
  }

  const handleRetryAutoConnect = (connectorId: ContextConnectorId): void => {
    setConnectDialog((current) =>
      current ? { ...current, submitting: true, error: null } : current
    )
    void callRuntimeRpc<ContextConnectConnectorResult>(
      hostScope.target,
      'contextAdapters.connectConnector',
      { connectorId, mode: 'auto' }
    )
      .then((result) => {
        if (result.status === 'connected') {
          setConnectDialog(null)
          notifyConnected(connectorId, result)
          return refresh()
        }
        setConnectDialog((current) =>
          current ? { ...current, submitting: false, error: result.reason } : current
        )
        return undefined
      })
      .catch((error: unknown) => {
        setConnectDialog((current) =>
          current ? { ...current, submitting: false, error: errorMessage(error) } : current
        )
      })
  }

  const handleSync = (connectorId: ContextConnectorId, accountId: string): void => {
    const key = `${String(connectorId)}:${accountId}`
    setSyncingKey(key)
    void callRuntimeRpc(hostScope.target, 'contextAdapters.syncConnector', {
      connectorId,
      accountId
    })
      .then(() => {
        toast.success(t('settings.contextConnectors.syncSuccess', 'Connector synced'))
        return refresh()
      })
      .catch((error: unknown) => {
        toast.error(errorMessage(error))
      })
      .finally(() => {
        setSyncingKey((current) => (current === key ? null : current))
      })
  }

  const handleDisconnect = async (connection: ContextConnectionSummary): Promise<void> => {
    const { connectorId, accountId, hostSignIn } = connection
    const name = connectorDisplayName(connectorId)
    if (
      hostSignIn &&
      !(await confirm({
        title: t('settings.contextConnectors.signOut.title', 'Sign out of {{name}}?', { name }),
        description: t(
          'settings.contextConnectors.signOut.description',
          'This signs {{account}} out of this computer. Every bot, terminal, and app here that uses it stops until you sign in again. To stop one bot, change its access in its panel instead.',
          { account: connection.accountLabel }
        ),
        confirmLabel: t('bots.connect.signOut.action', 'Sign out'),
        confirmVariant: 'destructive',
        surface: 'security'
      }))
    ) {
      return
    }
    const key = `${String(connectorId)}:${accountId}`
    setDisconnectingKey(key)
    void callRuntimeRpc(hostScope.target, 'contextAdapters.disconnectConnector', {
      connectorId,
      accountId,
      ...(hostSignIn ? { scope: 'this_computer' } : {})
    })
      .then(() => {
        toast.success(t('settings.contextConnectors.disconnectSuccess', 'Connector disconnected'))
        return refresh()
      })
      .catch((error: unknown) => {
        toast.error(errorMessage(error))
      })
      .finally(() => {
        setDisconnectingKey((current) => (current === key ? null : current))
      })
  }

  const handleApproveWrite = (requestId: string): void => {
    setResolvingApprovalId(requestId)
    void callRuntimeRpc(hostScope.target, 'contextAdapters.approveWriteRequest', { requestId })
      .then(() => {
        toast.success(
          t('settings.contextConnectors.approveSuccess', 'Write action approved and executed')
        )
        return refresh()
      })
      .catch((error: unknown) => {
        toast.error(errorMessage(error))
      })
      .finally(() => {
        setResolvingApprovalId((current) => (current === requestId ? null : current))
      })
  }

  const handleRejectWrite = (requestId: string): void => {
    setResolvingApprovalId(requestId)
    void callRuntimeRpc(hostScope.target, 'contextAdapters.rejectWriteRequest', { requestId })
      .then(() => {
        toast.success(t('settings.contextConnectors.rejectSuccess', 'Write action rejected'))
        return refresh()
      })
      .catch((error: unknown) => {
        toast.error(errorMessage(error))
      })
      .finally(() => {
        setResolvingApprovalId((current) => (current === requestId ? null : current))
      })
  }

  return (
    <>
      <UnifiedContextConnectorsView
        connections={connections}
        pendingApprovals={pendingApprovals}
        connectingConnectorId={connectingConnectorId}
        syncingKey={syncingKey}
        disconnectingKey={disconnectingKey}
        resolvingApprovalId={resolvingApprovalId}
        connectorDetails={connectorDetails}
        onConnect={handleConnect}
        onSync={handleSync}
        onDisconnect={(connection) => void handleDisconnect(connection)}
        onApproveWrite={handleApproveWrite}
        onRejectWrite={handleRejectWrite}
      />

      <ConnectContextAdapterDialog
        open={connectDialog !== null}
        connectorId={connectDialog?.connectorId ?? null}
        displayName={connectDialog ? connectorDisplayName(connectDialog.connectorId) : ''}
        oauthAvailable={connectDialog?.oauthAvailable ?? false}
        hint={connectDialog?.hint ?? null}
        submitting={connectDialog?.submitting ?? false}
        startingOAuth={connectDialog?.startingOAuth ?? false}
        oauthNotice={connectDialog?.oauthNotice ?? null}
        error={connectDialog?.error ?? null}
        onOpenChange={(open) => {
          if (!open) {
            setConnectDialog(null)
          }
        }}
        onSubmit={handleDialogSubmit}
        onStartOAuth={handleStartOAuth}
        onRetryAutoConnect={handleRetryAutoConnect}
      />
    </>
  )
}
