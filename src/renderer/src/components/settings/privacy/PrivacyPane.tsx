import React from 'react'
import {
  LOCAL_SETTINGS_HOST_SCOPE,
  type SettingsHostScope
} from '../host-scope/settings-host-scope'
import { SecurityAuditLogSection } from './SecurityAuditLogSection'
import { SecurityTrustControlsSection } from './SecurityTrustControlsSection'

export type PrivacyPaneProps = {
  hostScope?: SettingsHostScope
  requireSignedOwnerRuns?: boolean
  onToggleRequireSignedOwnerRuns?: (enabled: boolean) => void
}

export function PrivacyPane({
  hostScope = LOCAL_SETTINGS_HOST_SCOPE,
  requireSignedOwnerRuns,
  onToggleRequireSignedOwnerRuns
}: PrivacyPaneProps): React.JSX.Element {
  return (
    <div className="flex flex-col gap-7">
      <SecurityTrustControlsSection
        hostScope={hostScope}
        requireSignedOwnerRuns={requireSignedOwnerRuns}
        onToggleRequireSignedOwnerRuns={onToggleRequireSignedOwnerRuns}
      />
      <SecurityAuditLogSection hostScope={hostScope} />
    </div>
  )
}
