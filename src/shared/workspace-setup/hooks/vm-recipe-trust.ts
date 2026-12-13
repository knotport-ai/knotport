import { hashKnotportHookContent } from '../../hashing/knotport-hook-content-hash'
import type { KnotportVmRecipe, PersistedTrustedKnotportHooks } from '../knotport-yaml-hook-types'
import { canUseRepoWideTrust, isKnotportHookContentApproved } from './knotport-hook-trust-entries'

export type VmRecipeTrustRequiredDetails = {
  repoId: string
  recipeId: string
  contentHash: string
  commands: {
    create: string
    suspend?: string
    resume?: string
    destroy?: string
  }
}

export type VmRecipeTrustCheckResult =
  | { trusted: true; contentHash: string }
  | { trusted: false; trustRequired: VmRecipeTrustRequiredDetails }

export class EphemeralVmRecipeTrustRequiredError extends Error {
  readonly code = 'EPHEMERAL_VM_RECIPE_TRUST_REQUIRED'
  readonly trustRequired: VmRecipeTrustRequiredDetails

  constructor(trustRequired: VmRecipeTrustRequiredDetails) {
    super(
      `Repository VM recipe "${trustRequired.recipeId}" requires trust approval before executing shell commands.`
    )
    this.name = 'EphemeralVmRecipeTrustRequiredError'
    this.trustRequired = trustRequired
  }
}

/** Human-readable command summary for a single VM recipe (matches the trust dialog preview). */
export function formatVmRecipeTrustContent(recipe: KnotportVmRecipe): string {
  return [
    `# environmentRecipes.${recipe.id}`,
    `name: ${recipe.name}`,
    recipe.description ? `description: ${recipe.description}` : null,
    `create: ${recipe.create}`,
    recipe.suspend ? `suspend: ${recipe.suspend}` : null,
    recipe.resume ? `resume: ${recipe.resume}` : null,
    recipe.destroyDisabled ? 'destroy: none' : recipe.destroy ? `destroy: ${recipe.destroy}` : null
  ]
    .filter((entry): entry is string => entry !== null)
    .join('\n')
}

/** Combined trust preview text across all environmentRecipes in a repo's knotport.yaml. */
export function formatVmRecipesTrustContent(recipes: readonly KnotportVmRecipe[]): string {
  return recipes.map(formatVmRecipeTrustContent).join('\n\n')
}

/** Canonical SHA-256 hex digest over all shell command strings in a VM recipe. */
export function hashVmRecipeShellCommands(recipe: KnotportVmRecipe): string {
  const canonical = JSON.stringify({
    id: recipe.id,
    create: recipe.create.trim(),
    suspend: recipe.suspend?.trim() ?? null,
    resume: recipe.resume?.trim() ?? null,
    destroy: recipe.destroyDisabled ? null : (recipe.destroy?.trim() ?? null),
    destroyDisabled: recipe.destroyDisabled === true
  })
  return hashKnotportHookContent(canonical)
}

/**
 * Verifies explicit user trust approval for a repo-defined knotport.yaml VM recipe.
 * Fails closed unless the repo has single-host repo-wide trust or an approved vmRecipe content hash
 * matching either the canonical recipe command hash or the repo's vmRecipe trust-dialog hash.
 */
export function verifyRepoVmRecipeTrust(args: {
  repoId: string
  recipe: KnotportVmRecipe
  repoRecipes?: readonly KnotportVmRecipe[]
  trustedHooks?: PersistedTrustedKnotportHooks
  repos?: readonly { id: string }[]
}): VmRecipeTrustCheckResult {
  const { repoId, recipe, repoRecipes, trustedHooks = {}, repos = [{ id: repoId }] } = args
  const contentHash = hashVmRecipeShellCommands(recipe)

  if (canUseRepoWideTrust(trustedHooks, repos, repoId)) {
    return { trusted: true, contentHash }
  }

  const candidateHashes = [
    contentHash,
    hashKnotportHookContent(formatVmRecipeTrustContent(recipe)),
    ...(repoRecipes && repoRecipes.length > 0
      ? [hashKnotportHookContent(formatVmRecipesTrustContent(repoRecipes))]
      : [])
  ]

  if (
    candidateHashes.some((hash) =>
      isKnotportHookContentApproved(trustedHooks, repoId, 'vmRecipe', hash)
    )
  ) {
    return { trusted: true, contentHash }
  }

  return {
    trusted: false,
    trustRequired: {
      repoId,
      recipeId: recipe.id,
      contentHash,
      commands: {
        create: recipe.create,
        ...(recipe.suspend ? { suspend: recipe.suspend } : {}),
        ...(recipe.resume ? { resume: recipe.resume } : {}),
        ...(!recipe.destroyDisabled && recipe.destroy ? { destroy: recipe.destroy } : {})
      }
    }
  }
}
