import type { TabSplitTarget } from '@/store/slices/tabs/tabs-slice-contract'
import type { CreateWebRuntimeSessionBrowserTabArgs } from './web-runtime-browser-creation-context'
import { isWebRuntimeSessionActive } from '../../web-session-tabs-sync/identity/web-runtime-session-environment'

/** Only the staged tab can create a client split. Never reserve an empty group during a host call. */
export function resolveWebRuntimeBrowserClientTargetGroup(
  request: { workspaceId: string; targetGroupId?: string; split?: TabSplitTarget },
  environmentId: string
): Pick<
  CreateWebRuntimeSessionBrowserTabArgs,
  'targetGroupId' | 'clientTargetGroupId' | 'clientSplit'
> {
  if (request.split && isWebRuntimeSessionActive(environmentId)) {
    return { clientSplit: request.split }
  }
  return {
    targetGroupId: request.targetGroupId,
    // Client placement survives older hosts publishing a page before the create response.
    ...(request.targetGroupId ? { clientTargetGroupId: request.targetGroupId } : {})
  }
}

// With an anchor, only explicit client destinations count; host targetGroupId would pin staging outside the source group.
export function resolveWebRuntimeBrowserClientTargetGroupId(
  args: CreateWebRuntimeSessionBrowserTabArgs
): string | undefined {
  return args.clientAfterTabId
    ? args.clientTargetGroupId
    : (args.clientTargetGroupId ?? args.targetGroupId)
}
