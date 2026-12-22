import { useCallback, useEffect, useState } from 'react'
import { toast } from 'sonner'
import { useTranslate } from '@/i18n/use-translate'
import { useAppStore } from '@/store'
import { callRuntimeRpc } from '@/runtime/rpc/calls/runtime-rpc-call'
import { errorMessage } from '../../../../../shared/errors/error-message'
import type {
  ContextConnectConnectorResult,
  ContextConnectionSummary,
  ContextConnectorId,
  ContextDisconnectScope
} from '../../../../../shared/context-adapters/types'
import type { SettingsHostScope } from '../host-scope/settings-host-scope'
import {
  ConnectContextAdapterDialog,
  type ConnectConnectorDialogSubmission
} from './ConnectContextAdapterDialog'
import { announceConnectionsChange, onConnectionsChange } from './connections-changed'
import { connectorDisplayName } from './context-connector-rows'

type ConnectDialogState = {
  connectorId: ContextConnectorId
  oauthAvailable: boolean
  hint: string | null
  oauthNotice: string | null
  error: string | null
  submitting: boolean
  startingOAuth: boolean
}

export type HostConnections = {
  connections: readonly ContextConnectionSummary[]
  connectingConnectorId: ContextConnectorId | null
  /** `connectorId:accountId` of the account being synced. */
  syncingKey: string | null
  connect: (connectorId: ContextConnectorId) => void
  sync: (connectorId: ContextConnectorId, accountId: string) => void
  /** Rejects with the host's reason. */
  disconnect: (connection: ContextConnectionSummary, scope: ContextDisconnectScope) => Promise<void>
  /** Asks for a key when signing in needs one. */
  dialog: React.JSX.Element
}

/** The accounts this host is signed in to, and signing in, syncing and signing out. */
export function useHostConnections(hostScope: SettingsHostScope): HostConnections {
  const t = useTranslate()
  const [connections, setConnections] = useState<ContextConnectionSummary[]>([])
  const [connectingConnectorId, setConnectingConnectorId] = useState<ContextConnectorId | null>(
    null
  )
  const [connectDialog, setConnectDialog] = useState<ConnectDialogState | null>(null)
  const [syncingKey, setSyncingKey] = useState<string | null>(null)

  const refresh = useCallback(async () => {
    try {
      const answer = await callRuntimeRpc<{ connections: ContextConnectionSummary[] }>(
        hostScope.target,
        'contextAdapters.listConnections',
        {}
      )
      setConnections(answer.connections ?? [])
    } catch {
      // Older or unavailable host runtime: show default unconnected list quietly.
    }
  }, [hostScope.target])

  useEffect(() => {
    if (!hostScope.available) {
      return undefined
    }
    void refresh()
    return onConnectionsChange(() => void refresh())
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
          return announceConnectionsChange()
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
          return announceConnectionsChange()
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
          return announceConnectionsChange()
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
          return announceConnectionsChange()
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
        return announceConnectionsChange()
      })
      .catch((error: unknown) => {
        toast.error(errorMessage(error))
      })
      .finally(() => {
        setSyncingKey((current) => (current === key ? null : current))
      })
  }

  const disconnect: HostConnections['disconnect'] = async (
    { connectorId, accountId, hostSignIn },
    scope
  ) => {
    await callRuntimeRpc(hostScope.target, 'contextAdapters.disconnectConnector', {
      connectorId,
      accountId,
      // An account only Knotport holds has no other place to sign out of.
      ...(hostSignIn ? { scope } : {})
    })
    toast.success(t('settings.contextConnectors.disconnectSuccess', 'Connector disconnected'))
    announceConnectionsChange()
    // The rows for the gh CLI and the issue tracker use the same sign-in, and read it on their own.
    const store = useAppStore.getState()
    if (connectorId === 'github') {
      void store.refreshPreflightStatus({ force: true })
    } else if (connectorId === 'linear') {
      void store.checkLinearConnection(true)
    }
  }

  return {
    connections,
    connectingConnectorId,
    syncingKey,
    connect: handleConnect,
    sync: handleSync,
    disconnect,
    dialog: (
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
    )
  }
}
