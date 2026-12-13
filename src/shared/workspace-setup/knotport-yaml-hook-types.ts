import type { ProjectSecretDeclaration } from '../project/project-config-types'

export type SetupRunPolicy = 'ask' | 'run-by-default' | 'skip-by-default'
export type SetupAgentStartupPolicy = 'start-immediately' | 'wait-for-setup'
export type HookCommandSourcePolicy = 'shared-only' | 'local-only' | 'run-both'

export type KnotportProjectCommand = {
  name: string
  command: string
  description?: string
  port?: number
  icon?: string
}

export type KnotportHooks = {
  scripts: {
    setup?: string // Runs after worktree is created
    initialize?: string // Runs on fresh checkout / cloud snapshot build
    refresh?: string // Runs when a cached checkout moves to a newer commit
    archive?: string // Runs before worktree is archived
  }
  setupAgentStartupPolicy?: SetupAgentStartupPolicy
  issueCommand?: string // Shared default command for linked GitHub issues
  defaultTabs?: KnotportDefaultTabTemplate[] // Terminal tabs to create once for a new worktree
  commands?: KnotportProjectCommand[] // Named on-demand project commands (test, lint, dev, etc.)
  secrets?: ProjectSecretDeclaration[] // Portable secret names only (never values or vault refs)
  environmentRecipes?: KnotportVmRecipe[] // Project-scoped per-workspace environment recipes
  environmentRecipeDiagnostics?: KnotportVmRecipeDiagnostic[] // Non-fatal validation issues from environmentRecipes
  worktree?: KnotportWorktreeDefaults // Project-scoped defaults applied when a worktree is created
}

export type KnotportWorktreeDefaults = {
  // Share large rebuildable directories such as node_modules across worktrees instead of copying installs.
  sharedDirectories?: string[]
  // Copy untracked files matching these relative paths/patterns (e.g. .env.local) into new worktrees.
  include?: string[]
}

export type KnotportDefaultTabTemplate = {
  title?: string
  color?: string
  command?: string
}

export type EphemeralVmCheckoutMode = 'knotport-worktree' | 'provisioned-root'

export type KnotportVmRecipe = {
  id: string
  name: string
  create: string
  checkoutMode?: EphemeralVmCheckoutMode
  description?: string
  suspend?: string
  resume?: string
  destroy?: string
  destroyDisabled?: boolean
  // Per-mode wall-clock limits; knotport.yaml accepts one number for every mode or a per-mode map.
  timeoutSeconds?: KnotportVmRecipeTimeoutSeconds
  // Opt-in allowlist of Knotport's environment variables the scripts receive (plus a safe base set).
  // Omitted means scripts inherit the full environment.
  passEnv?: string[]
}

export type KnotportVmRecipeLifecycleMode = 'create' | 'suspend' | 'resume' | 'destroy'

export type KnotportVmRecipeTimeoutSeconds = Partial<Record<KnotportVmRecipeLifecycleMode, number>>

export type KnotportVmRecipeDiagnostic = {
  index: number
  field?: string
  message: string
}

export type RepoHookSettings = {
  // Retain the old hook-UI mode so persisted state reads without migration.
  mode: 'auto' | 'override'
  setupRunPolicy?: SetupRunPolicy
  setupAgentStartupPolicy?: SetupAgentStartupPolicy
  commandSourcePolicy?: HookCommandSourcePolicy
  scripts: {
    setup: string
    archive: string
  }
}

export type PersistedTrustedKnotportHookEntry = {
  contentHash: string
  approvedAt: number
  /** Earlier approvals, newest first, so switching between branches' scripts doesn't re-prompt. */
  previousContentHashes?: string[]
}

export type PersistedTrustedKnotportHookRepo = {
  all?: {
    approvedAt: number
  }
  setup?: PersistedTrustedKnotportHookEntry
  initialize?: PersistedTrustedKnotportHookEntry
  refresh?: PersistedTrustedKnotportHookEntry
  commands?: PersistedTrustedKnotportHookEntry
  archive?: PersistedTrustedKnotportHookEntry
  issueCommand?: PersistedTrustedKnotportHookEntry
  vmRecipe?: PersistedTrustedKnotportHookEntry
}

export type PersistedTrustedKnotportHooks = Record<string, PersistedTrustedKnotportHookRepo>
