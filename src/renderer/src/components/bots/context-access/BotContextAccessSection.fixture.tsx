import React, { useState } from 'react'
import { defineFixture } from '../../../component-fixtures/component-fixture'
import type {
  BotConnectorPermissionMode,
  ContextConnectorId
} from '../../../../../shared/context-adapters/types'
import { BotContextAccessCard, type BotContextAccessRowData } from './BotContextAccessSection'

const SEEDED_ROWS: BotContextAccessRowData[] = [
  {
    connection: {
      connectorId: 'gmail',
      displayName: 'Gmail',
      accountId: 'alex@acme.dev',
      accountLabel: 'alex@acme.dev',
      status: 'connected',
      capabilities: { canRead: true, canWrite: true, supportsIncrementalSync: true }
    },
    mode: 'ask_on_write'
  },
  {
    connection: {
      connectorId: 'google_calendar',
      displayName: 'Google Calendar',
      accountId: 'alex@acme.dev',
      accountLabel: 'alex@acme.dev',
      status: 'connected',
      capabilities: { canRead: true, canWrite: true, supportsIncrementalSync: true }
    },
    mode: 'read'
  },
  {
    connection: {
      connectorId: 'github',
      displayName: 'GitHub',
      accountId: 'acme-org',
      accountLabel: 'acme-org',
      status: 'connected',
      capabilities: { canRead: true, canWrite: true, supportsIncrementalSync: true }
    },
    mode: 'auto_write'
  },
  {
    connection: {
      connectorId: 'timneh',
      displayName: 'Timneh',
      accountId: 'default',
      accountLabel: 'Local memory node',
      status: 'connected',
      capabilities: { canRead: true, canWrite: true, supportsIncrementalSync: true }
    },
    mode: 'off'
  }
]

function InteractivePreview({ disabled = false }: { disabled?: boolean }): React.JSX.Element {
  const [modes, setModes] = useState<Record<string, BotConnectorPermissionMode>>({
    gmail: 'ask_on_write',
    google_calendar: 'read',
    github: 'auto_write',
    timneh: 'off'
  })

  const rows: BotContextAccessRowData[] = SEEDED_ROWS.map((row) => ({
    ...row,
    mode: modes[String(row.connection.connectorId)] ?? row.mode
  }))

  const handleChange = (
    connectorId: ContextConnectorId,
    mode: BotConnectorPermissionMode
  ): void => {
    setModes((current) => ({ ...current, [String(connectorId)]: mode }))
  }

  return (
    <div className="bg-background p-2">
      <BotContextAccessCard rows={rows} disabled={disabled} onChangeMode={handleChange} />
    </div>
  )
}

export const allModes = defineFixture({
  width: 372,
  render: () => <InteractivePreview />
})

export const narrowPanel = defineFixture({
  width: 308,
  render: () => <InteractivePreview />
})

export const readOnlyState = defineFixture({
  width: 372,
  render: () => <InteractivePreview disabled />
})
