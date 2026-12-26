// Agent skills: a folder whose root holds SKILL.md, read with the same frontmatter rules skill
// discovery uses. The registry wants a skill as one archive, so the folder is packed into a
// deterministic tar. Instructions alone declare nothing; bundled scripts touch files and run
// commands, so they declare filesystem access and side effects.
import { summarizeSkillMarkdown } from '../../../shared/skills/discovery/skill-metadata'
import { fileBaseName, readFileText, type ExtractorFile } from './extractor-files'
import { NO_RISK, type ArtifactExtractor } from './extractor-types'

const SCRIPT_FILE = /\.(?:sh|bash|zsh|py|js|mjs|cjs|ts|rb|pl|ps1|bat|cmd)$/i

function isSkillRoot(file: ExtractorFile): boolean {
  return fileBaseName(file) === 'skill.md' && !file.logicalPath.includes('/')
}

export const skillExtractor: ArtifactExtractor = {
  id: 'skill',
  claim: (set) => (set.isDirectory && set.files.some(isSkillRoot) ? set.files : []),
  extract: async (claimed, set) => {
    const skillFile = claimed.find(isSkillRoot)
    if (!skillFile) {
      return null
    }
    const summary = summarizeSkillMarkdown((await readFileText(skillFile, 512 * 1024)) ?? '')
    const scripts = claimed.some(
      (file) => file.logicalPath.startsWith('scripts/') || SCRIPT_FILE.test(file.logicalPath)
    )
    return {
      extractor: 'skill',
      format: 'skill',
      kinds: ['skill'],
      capability: { id: 'skill.instructions', operations: [summary.name ?? set.rootName] },
      risk: scripts
        ? { network_egress: false, filesystem: true, side_effects: true, sandbox_required: true }
        : { ...NO_RISK, sandbox_required: true },
      packAs: 'skill_archive',
      name: summary.name ?? set.rootName
    }
  }
}
