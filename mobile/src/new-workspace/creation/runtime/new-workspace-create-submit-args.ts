import type { Dispatch, SetStateAction } from 'react'
import type { PersistedTrustedKnotportHooks } from '../../../../../src/shared/workspace-setup/knotport-yaml-hook-types'
import type { RetiredNameRegistry } from '../../../../../src/shared/worktree/naming/retired-name-registry'
import type { RpcClient } from '../../../transport/rpc/rpc-client-contract'
import type { WorktreeCreateParent } from '../worktree-create-retry'
import type { SetupDecision as WorkspaceCreateSetupDecision } from '../../../../../src/shared/worktree/create-types'
import type { AgentLaunchSupport } from '../../../session/agent-launch/agent-launch-request'
import type { WorkspaceSshGate } from '../workspace-ssh-gate'
import type { useMobileComposerSource } from '../../source-selection/use-mobile-composer-source'
import type { WorktreeCreateIdempotencySupport } from '../worktree-create-idempotency-policy'
import type {
  NewWorktreeAgentOption,
  NewWorktreeRuntimeSettings
} from './new-worktree-agent-selection'
import type {
  MobileWorkspaceRepo,
  NewWorktreeFolderSubmit,
  NewWorktreeModalProps,
  SetupRunPolicy
} from '../forms/new-worktree-modal-types'
import type { ExecutionHostId } from '../../../../../src/shared/execution-host/execution-host'
import type { NewWorktreeDrawerView } from '../modal/use-new-worktree-drawer-navigation'
import type { WorktreeNameSource } from '../../../../../src/shared/worktree/naming/worktree-name-suggestion'

type Composer = ReturnType<typeof useMobileComposerSource>

export type NewWorkspaceCreateSubmitArgs = {
  client: RpcClient | null
  hostId?: string
  repos: readonly MobileWorkspaceRepo[]
  selectedRepo: MobileWorkspaceRepo | null
  selectedAgent: NewWorktreeAgentOption
  setSelectedAgent: (agent: NewWorktreeAgentOption) => void
  setAgentOverridden: (overridden: boolean) => void
  runtimeSettings: NewWorktreeRuntimeSettings | null
  setRuntimeSettings: (settings: NewWorktreeRuntimeSettings) => void
  detectedAgentIds: Set<string> | null
  sshGate: WorkspaceSshGate
  composer: Composer
  note: string
  existingWorktreePaths?: readonly string[]
  existingWorktrees?: readonly WorktreeNameSource[]
  retiredWorktreeNames: RetiredNameRegistry
  setupCommand: string | null
  setupRunPolicy: SetupRunPolicy
  setupDecisionChoice: Exclude<WorkspaceCreateSetupDecision, 'inherit'> | null
  runSetup: boolean
  setupWait: boolean | null
  trustedKnotportHooks: PersistedTrustedKnotportHooks
  setTrustedKnotportHooks: (trust: PersistedTrustedKnotportHooks) => void
  getWorktreeCreateCutoverSupport: () => Promise<WorktreeCreateIdempotencySupport | false>
  getAgentLaunchSupport: () => Promise<AgentLaunchSupport | false>
  getBranchIntentSupport: (intent: 'open-existing-v2' | 'create-new') => Promise<boolean>
  transitionDrawer: (view: Exclude<NewWorktreeDrawerView, 'transition'>) => void
  setError: Dispatch<SetStateAction<string>>
  onCreated: NewWorktreeModalProps['onCreated']
  onClose: () => void
  /** Opened from a folder: creates on that folder's host, attached to it, owned by the folder screen. */
  folderLaunch?: NewWorktreeFolderSubmit & {
    executionHostId: ExecutionHostId
    parent: WorktreeCreateParent
  }
}
