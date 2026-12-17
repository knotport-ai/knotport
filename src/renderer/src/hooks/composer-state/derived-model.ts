import type { useProjectGroupSetup } from './workspace-setup/use-project-group-setup'
import type { FolderSetupSupport } from '@/lib/workspace/creation/setup/folder-setup-support'
import type { GitHubWorkItem } from '../../../../shared/github/work-items/work-item-types'
import type {
  KnotportHooks,
  SetupRunPolicy
} from '../../../../shared/workspace-setup/knotport-yaml-hook-types'
import type { SparsePreset } from '../../../../shared/worktree/create-types'
import type { RetiredNameRegistry } from '../../../../shared/worktree/naming/retired-name-registry'
import type { GitHubLinkQuery } from '../../../../shared/new-workspace/github-links'
import type { SetupConfig } from '../../../../shared/workspace-setup/hooks/knotport-hook-setup-config'

export type ComposerDerivedModel = {
  groupSetup: ReturnType<typeof useProjectGroupSetup>
  sparsePresetsForRepo: SparsePreset[]
  sparsePresets: SparsePreset[]
  normalizedSparseDirectories: string[]
  effectivePresetId: string | null
  sparseError: string | null
  parsedLinkedIssueNumber: number | null
  effectiveLinkedPR: number | null
  currentYamlHooks: KnotportHooks | null
  setupConfig: SetupConfig | null
  /** False for a folder project whose host predates folder setup; its setup controls stay hidden. */
  setupSupport: FolderSetupSupport
  setupPolicy: SetupRunPolicy
  linkedWorkItemProvider: 'github' | 'gitlab' | 'linear' | null
  requiresExplicitSetupChoice: boolean
  resolvedSetupDecision: 'skip' | 'run' | null
  isSetupCheckPending: boolean
  shouldWaitForSetupCheck: boolean
  retiredNamesRefreshKey: string
  retiredWorktreeNames: RetiredNameRegistry
  getFallbackWorktreeName: () => string
  workspaceSeedName: string
  shouldApplyLinkedOnlyTemplate: boolean
  linkedOnlyTemplatePrompt: string
  normalizedLinkQuery: GitHubLinkQuery
  filteredLinkItems: GitHubWorkItem[]
}
