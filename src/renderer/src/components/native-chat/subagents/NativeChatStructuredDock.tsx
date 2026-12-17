import type { RuntimeClientTarget } from '../../../../../shared/remote-runtime/host-catalog/runtime-client-target'
import { NativeChatWorkerDockFrame } from '../tools/tasks/dock/NativeChatWorkerDockFrame'
import { NativeChatWorkerApprovalStack } from '../worker-approvals/NativeChatWorkerApprovals'
import { useNativeChatPinnedWorkerApprovals } from '../worker-approvals/native-chat-worker-approval-feed'

export function NativeChatStructuredDock(props: {
  target: RuntimeClientTarget
  party: string | null
  isVisible: boolean
}) {
  const approvals = useNativeChatPinnedWorkerApprovals(props.target, props.party)
  return approvals.length ? (
    <NativeChatWorkerDockFrame>
      <NativeChatWorkerApprovalStack
        approvals={approvals}
        target={props.target}
        isVisible={props.isVisible}
      />
    </NativeChatWorkerDockFrame>
  ) : null
}
