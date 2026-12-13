import { rm } from 'node:fs/promises'
import { join } from 'node:path'
import { SKILL_INSTALL_PROVIDERS } from '../../shared/skills/installation/skill-install-providers'
import {
  readUserClaudeConfigDir,
  resolveClaudeDefaultHome
} from '../claude-accounts/profiles/claude-profile-paths'
import {
  nativeBundledSkillFilesystem,
  type BundledSkillFilesystem
} from '../skills/bundled-skill-install/bundled-skill-filesystem'
import {
  bundledSkillPathKey,
  resolveBundledSkillRealPath,
  resolveBundledSkillTargets,
  type BundledSkillTargetRoot
} from '../skills/bundled-skill-install/bundled-skill-targets'
import { formerSkillRootPaths } from '../skills/bundled-skill-install/former-skill-roots'
import {
  retireWithdrawnBundledSkills,
  type WithdrawnBundledSkillResult
} from '../skills/bundled-skill-install/withdrawn-bundled-skills'
import {
  resolveEnvironmentSkillProviderRoots,
  withClaudeSkillProviderRoot
} from '../skills/providers/skill-provider-runtime-roots'

/** Where the last Jira build kept its site list and one token file per site. */
export function retiredJiraCredentialPaths(homeDirectory: string): string[] {
  const knotportDirectory = join(homeDirectory, '.knotport')
  return [join(knotportDirectory, 'jira-sites.json'), join(knotportDirectory, 'jira-tokens')]
}

/** Every agent folder Knotport may have placed a skill in, whether or not that agent is installed now. */
async function allSkillRoots(
  filesystem: BundledSkillFilesystem,
  homeDirectory: string,
  env: NodeJS.ProcessEnv
): Promise<BundledSkillTargetRoot[]> {
  const destination = { scope: 'global' as const, homeDirectory }
  const roots = await resolveBundledSkillTargets(
    {
      destination,
      agents: SKILL_INSTALL_PROVIDERS.map((provider) => provider.id),
      providerRootOverrides: withClaudeSkillProviderRoot(
        resolveEnvironmentSkillProviderRoots(env, homeDirectory),
        resolveClaudeDefaultHome(homeDirectory, readUserClaudeConfigDir(env))
      )
    },
    filesystem
  )
  const known = new Set(roots.map((root) => bundledSkillPathKey(root.realPath)))
  for (const path of formerSkillRootPaths(destination)) {
    const realPath = await resolveBundledSkillRealPath(filesystem, path)
    if (!known.has(bundledSkillPathKey(realPath))) {
      roots.push({ role: 'agent', path, realPath, agents: [] })
    }
  }
  return roots
}

/** Deletes saved Jira credentials and Knotport's untouched Jira skill copies on this host. */
export async function removeRetiredJiraHostData(input: {
  homeDirectory: string
  env?: NodeJS.ProcessEnv
  filesystem?: BundledSkillFilesystem
}): Promise<WithdrawnBundledSkillResult> {
  const filesystem = input.filesystem ?? nativeBundledSkillFilesystem
  await Promise.all(
    retiredJiraCredentialPaths(input.homeDirectory).map((path) =>
      rm(path, { recursive: true, force: true })
    )
  )
  return retireWithdrawnBundledSkills({
    filesystem,
    homeDirectory: input.homeDirectory,
    roots: await allSkillRoots(filesystem, input.homeDirectory, input.env ?? process.env)
  })
}
