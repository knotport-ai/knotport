import React, { useState } from 'react'
import { defineFixture } from '../../../component-fixtures/component-fixture'
import type {
  ContextConnectionSummary,
  ContextConnectorId,
  WriteApprovalRequest
} from '../../../../../shared/context-adapters/types'
import {
  ConnectContextAdapterDialog,
  UnifiedContextConnectorsView
} from './UnifiedContextConnectorsSection'

const NOW = Date.now()

const SEEDED_CONNECTIONS: ContextConnectionSummary[] = [
  {
    connectorId: 'gmail',
    displayName: 'Gmail',
    accountId: 'alex@acme.dev',
    accountLabel: 'alex@acme.dev',
    status: 'connected',
    capabilities: { canRead: true, canWrite: true, supportsIncrementalSync: true },
    indexedItemCount: 342,
    lastSyncedAt: NOW - 4 * 60_000
  },
  {
    connectorId: 'github',
    displayName: 'GitHub',
    accountId: 'acme-org',
    accountLabel: 'acme-org',
    status: 'connected',
    capabilities: { canRead: true, canWrite: true, supportsIncrementalSync: true },
    indexedItemCount: 128,
    lastSyncedAt: NOW - 12 * 60_000
  }
]

const SEEDED_APPROVALS: WriteApprovalRequest[] = [
  {
    id: 'req-gh-1042',
    botId: 'release-assistant',
    connectorId: 'github',
    accountId: 'acme-org',
    action: 'comment_issue',
    payload: {
      owner: 'acme-org',
      repo: 'knotport',
      issueNumber: 1042,
      body: 'Verified fix on staging.'
    },
    summary: 'Comment on acme-org/knotport#1042: "Verified fix on staging."',
    status: 'pending',
    createdAt: NOW - 3 * 60_000
  }
]

function InteractiveOverview(): React.JSX.Element {
  const [connections, setConnections] = useState<ContextConnectionSummary[]>(SEEDED_CONNECTIONS)
  const [approvals, setApprovals] = useState<WriteApprovalRequest[]>(SEEDED_APPROVALS)
  const [dialogConnector, setDialogConnector] = useState<ContextConnectorId | null>(null)

  const handleDisconnect = (connectorId: ContextConnectorId, accountId: string): void => {
    setConnections((current) =>
      current.filter((item) => !(item.connectorId === connectorId && item.accountId === accountId))
    )
  }

  const handleResolve = (requestId: string): void => {
    setApprovals((current) => current.filter((item) => item.id !== requestId))
  }

  return (
    <div className="bg-background p-6">
      <UnifiedContextConnectorsView
        connections={connections}
        pendingApprovals={approvals}
        onConnect={(connectorId) => setDialogConnector(connectorId)}
        onSync={() => {}}
        onDisconnect={handleDisconnect}
        onApproveWrite={handleResolve}
        onRejectWrite={handleResolve}
      />
      <ConnectContextAdapterDialog
        open={dialogConnector !== null}
        connectorId={dialogConnector}
        displayName={dialogConnector ? String(dialogConnector) : ''}
        oauthAvailable={dialogConnector === 'gmail'}
        onOpenChange={(open) => {
          if (!open) {
            setDialogConnector(null)
          }
        }}
        onSubmit={() => setDialogConnector(null)}
      />
    </div>
  )
}

export const overviewWithPendingApprovals = defineFixture({
  width: 720,
  render: () => <InteractiveOverview />
})

export const allDisconnectedWithConnectButtons = defineFixture({
  width: 720,
  render: () => (
    <div className="bg-background p-6">
      <UnifiedContextConnectorsView connections={[]} pendingApprovals={[]} onConnect={() => {}} />
    </div>
  )
})

export const connectAdapterDialog = defineFixture({
  width: 720,
  render: () => (
    <div className="min-h-[460px] bg-background p-6">
      <UnifiedContextConnectorsView connections={[]} pendingApprovals={[]} onConnect={() => {}} />
      <ConnectContextAdapterDialog
        open
        connectorId="gmail"
        displayName="Gmail"
        oauthAvailable
        onOpenChange={() => {}}
        onSubmit={() => {}}
        onStartOAuth={() => {}}
      />
    </div>
  )
})
