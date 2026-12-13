import { useEffect } from 'react'
import { subscribeStructuredAttentionViews } from '@/attention/agent-subject-read-actions'
import { subscribeAutoAckPresenceSignals } from './agent-auto-ack-presence'
import { useAppStore } from '@/store/index'
import { isLocalDesktopHost } from '@/app-shell/platform/web-client-location'
import { startOnScreenAttentionScan } from './on-screen-attention-scan'
import { KNOTPORT_SIDEBAR_INPUTS_IS_MAIN } from '../../../shared/sidebar-list/feed/sidebar-inputs-switch'
import {
  createClientWorkspaceViewReporter,
  subscribeViewReportPresenceSignals
} from './client-workspace-view-report'

export function useReadOnScreenAttention(): void {
  useEffect(
    () =>
      startOnScreenAttentionScan(useAppStore, {
        readDesktopAway: !isLocalDesktopHost()
          ? null
          : async () => window.api?.notifications?.getDesktopAwayState?.(),
        subscribeStructuredViews: subscribeStructuredAttentionViews,
        ...(KNOTPORT_SIDEBAR_INPUTS_IS_MAIN
          ? {
              subscribePresenceSignals: subscribeViewReportPresenceSignals,
              viewReporter: createClientWorkspaceViewReporter()
            }
          : { subscribePresenceSignals: subscribeAutoAckPresenceSignals })
      }),
    []
  )
}
