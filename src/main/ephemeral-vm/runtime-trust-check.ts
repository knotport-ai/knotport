import { ShellRecipeDriver } from '../environment-providers/shell-recipe-driver'
import type { EphemeralVmRecipeStartFailure } from '../../shared/remote-runtime/ephemeral-vm-recipes/ephemeral-vm-recipe-runner'
import { ephemeralVmFailure } from '../../shared/remote-runtime/ephemeral-vm-recipes/ephemeral-vm-failure-copy'
import {
  verifyRepoVmRecipeTrust,
  type VmRecipeTrustRequiredDetails
} from '../../shared/workspace-setup/hooks/vm-recipe-trust'
import type {
  KnotportVmRecipe,
  PersistedTrustedKnotportHooks
} from '../../shared/workspace-setup/knotport-yaml-hook-types'

export type ProvisionTrustGateFailure = {
  ok: false
  start: EphemeralVmRecipeStartFailure
  trustRequired: VmRecipeTrustRequiredDetails
}

/** Verifies trust for repo-defined VM recipes before provisioning runs any host shell command. */
export function checkProvisionRecipeTrust(args: {
  repoPath: string
  repoId?: string
  recipe: KnotportVmRecipe
  recipeSource?: 'plugin' | 'repo'
  repoRecipes?: readonly KnotportVmRecipe[]
  trustedHooks?: PersistedTrustedKnotportHooks
  repos?: readonly { id: string }[]
  projectId?: string
  workspaceId?: string
  workspaceName?: string
}): ProvisionTrustGateFailure | null {
  if (args.recipeSource === 'plugin') {
    return null
  }
  const trust = verifyRepoVmRecipeTrust({
    repoId: args.repoId ?? args.repoPath,
    recipe: args.recipe,
    repoRecipes: args.repoRecipes,
    trustedHooks: args.trustedHooks,
    repos: args.repos
  })
  if (trust.trusted) {
    return null
  }
  return {
    ok: false,
    trustRequired: trust.trustRequired,
    start: {
      ok: false,
      context: {
        recipeId: args.recipe.id,
        repoPath: args.repoPath,
        projectId: args.projectId,
        workspaceId: args.workspaceId,
        workspaceName: args.workspaceName
      },
      stdout: '',
      stderr: '',
      exitCode: null,
      signal: null,
      ...ephemeralVmFailure('recipeTrustRequired', { recipeId: args.recipe.id })
    }
  }
}

export function createTrustedProvisionDriver(args: {
  recipe: KnotportVmRecipe
  repoPath: string
  repoId?: string
  recipeSource?: 'plugin' | 'repo'
  repoRecipes?: readonly KnotportVmRecipe[]
  trustedHooks?: PersistedTrustedKnotportHooks
  repos?: readonly { id: string }[]
}): ShellRecipeDriver {
  return new ShellRecipeDriver(args.recipe, args.repoPath, {
    repoId: args.repoId ?? args.repoPath,
    recipeSource: args.recipeSource ?? 'repo',
    trustedHooks: args.trustedHooks,
    repos: args.repos,
    repoRecipes: args.repoRecipes
  })
}
