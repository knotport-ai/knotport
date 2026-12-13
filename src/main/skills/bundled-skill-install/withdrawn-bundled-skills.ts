import { join } from 'node:path'
import { classifyBundledSkillPath } from './bundled-skill-classification'
import type { BundledSkillFilesystem } from './bundled-skill-filesystem'
import type { BundledSkillSource } from './bundled-skill-sources'
import {
  bundledSkillPathKey,
  linkPointsAt,
  type BundledSkillTargetRoot
} from './bundled-skill-targets'
import { isOtherBuildCopy } from './bundled-skill-written-digests'

export type WithdrawnBundledSkill = Pick<BundledSkillSource, 'name' | 'releasedDigests'>

/** Skills Knotport no longer ships, with every SKILL.md digest it released (resources/skills/released-digests.json). */
export const WITHDRAWN_BUNDLED_SKILLS: readonly WithdrawnBundledSkill[] = [
  {
    name: 'knotport-jira',
    releasedDigests: [
      '127ee1f765ebd0364b0e6da45157779c7a51ee45975c6c7d8995b968f4519793',
      '8c70206d1b6d6e884b6c4cec1eb9eb5e075a4be943d2cca75c973d19791392fb',
      'a16e1a52bfc764c89bcfc28794bdf97441ab3a8470e819139094cb08bea21a29',
      'a71f7a82ec9ca43d2f771b83c585d543b0ee8b9b1f3c690df559cec88fd873b4',
      'b527a7c59c97ead5a314f7f62b003b740b909f17bbcc2974dc2dad9b4fd5d12e',
      'bcf6cc2269e82e2e5aa795b6e5126cfda8c18dedbc2e1ed703a01bc42495d5a3',
      'ca83c4662fbc2306efb9043674998b0ca5abacc78ec2e5f85e5db80288e6777a'
    ]
  },
  {
    name: 'knotport-jira-tickets',
    releasedDigests: [
      '53303f3f20e49dc807e5622ad084e808514f2ff9ff99000115596b6a79b14311',
      'be9e25d5d3aedc9f7bf19ed131ef0c46a269a07ed483054f22d413d6154d6542'
    ]
  }
]

export type WithdrawnBundledSkillResult = { removed: string[]; kept: string[] }

/** Only Knotport's untouched copy: its SKILL.md alone, as a release shipped it or some build here wrote it. */
async function isKnotportCopy(
  filesystem: BundledSkillFilesystem,
  homeDirectory: string,
  skill: WithdrawnBundledSkill,
  path: string
): Promise<boolean> {
  const source = { ...skill, text: '' }
  const { folderClass, observed } = await classifyBundledSkillPath(filesystem, path, source, '')
  if (folderClass === 'released') {
    return true
  }
  return (
    observed.kind === 'folder' &&
    observed.entries.length === 1 &&
    (await isOtherBuildCopy(filesystem, { homeDirectory }, skill, observed))
  )
}

/**
 * Removes Knotport's copies of withdrawn skills from each agent skill folder. Copies the user
 * edited or added files to, and links Knotport did not make, stay where they are.
 */
export async function retireWithdrawnBundledSkills(input: {
  filesystem: BundledSkillFilesystem
  homeDirectory: string
  /** Shared root first, so agent links into it are judged after it is retired. */
  roots: readonly BundledSkillTargetRoot[]
  skills?: readonly WithdrawnBundledSkill[]
}): Promise<WithdrawnBundledSkillResult> {
  const { filesystem, homeDirectory, roots } = input
  const result: WithdrawnBundledSkillResult = { removed: [], kept: [] }
  const shared = roots.find((root) => root.role === 'shared')
  for (const skill of input.skills ?? WITHDRAWN_BUNDLED_SKILLS) {
    const sharedSlot = shared ? join(shared.realPath, skill.name) : null
    for (const root of roots) {
      const path = join(root.path, skill.name)
      const stat = await filesystem.stat(path)
      if (!stat || stat.kind === 'missing') {
        continue
      }
      let retire = false
      if (stat.kind === 'symlink') {
        const target = await filesystem.readLink(path)
        const linked = await filesystem.realpath(path)
        // Knotport links agents to the shared copy; the link goes only when that copy is gone.
        retire =
          target !== null &&
          sharedSlot !== null &&
          bundledSkillPathKey(join(root.realPath, skill.name)) !==
            bundledSkillPathKey(sharedSlot) &&
          (await linkPointsAt(filesystem, path, { target, linked }, sharedSlot)) &&
          (await filesystem.stat(sharedSlot))?.kind === 'missing'
      } else if (stat.kind === 'directory') {
        retire = await isKnotportCopy(filesystem, homeDirectory, skill, path)
      }
      if (!retire) {
        result.kept.push(path)
        continue
      }
      try {
        await filesystem.remove(path)
        result.removed.push(path)
      } catch {
        result.kept.push(path)
      }
    }
  }
  return result
}
