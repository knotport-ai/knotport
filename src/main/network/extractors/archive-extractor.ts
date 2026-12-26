// Zip and tar bundles: the archive is one blob, and its listing (each file's path, size and
// SHA-256) is kept for the preview and for preflight, so a reader can check a file without
// unpacking it. A zip or tar holding SKILL.md at its root, or in its one top folder, is a skill.
import {
  listArchive,
  archiveFormatOf,
  type ArchiveEntry,
  type ArchiveListing
} from './archive-listing'
import { fileBaseName } from './extractor-files'
import { NO_RISK, type ArtifactExtractor } from './extractor-types'

function holdsSkill(listing: ArchiveListing): boolean {
  return (
    listing.format !== 'tar.gz' &&
    listing.entries.some((entry) => /^(?:[^/]+\/)?SKILL\.md$/i.test(entry.path))
  )
}

export const archiveExtractor: ArtifactExtractor = {
  id: 'archive',
  claim: (set) => set.files.filter((file) => archiveFormatOf(file) !== null),
  extract: async (claimed) => {
    const archives: Record<string, ArchiveListing> = {}
    const contents: ArchiveEntry[] = []
    const roles: Record<string, 'bundle' | 'skill_archive'> = {}
    let skill = false
    for (const file of claimed) {
      const listing = await listArchive(file)
      if (!listing) {
        continue
      }
      archives[file.logicalPath] = listing
      const isSkill = holdsSkill(listing)
      skill ||= isSkill
      roles[file.logicalPath] = isSkill ? 'skill_archive' : 'bundle'
      contents.push(...listing.entries.slice(0, Math.max(0, 1000 - contents.length)))
    }
    const first = claimed.find((file) => archives[file.logicalPath])
    if (!first) {
      return null
    }
    return {
      extractor: 'archive',
      format: archives[first.logicalPath]?.format ?? 'zip',
      kinds: skill ? ['skill', 'bundle'] : ['bundle'],
      risk: { ...NO_RISK, sandbox_required: true },
      blobRoles: roles,
      contents,
      archives,
      name: fileBaseName(first).replace(/\.(?:zip|tar|tar\.gz|tgz)$/, '')
    }
  }
}
