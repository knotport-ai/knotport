import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  symlinkSync,
  writeFileSync
} from 'node:fs'
import { readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { bundledSkillTextDigest } from '../skills/bundled-skill-install/bundled-skill-classification'
import { WITHDRAWN_BUNDLED_SKILLS } from '../skills/bundled-skill-install/withdrawn-bundled-skills'
import { removeRetiredJiraHostData } from './retired-jira-host-data'

let home = ''

beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), 'knotport-retired-jira-home-'))
})

afterEach(() => {
  rmSync(home, { recursive: true, force: true })
})

function exists(path: string): boolean {
  try {
    lstatSync(path)
    return true
  } catch {
    return false
  }
}

function writeSkill(name: string, text: string, extraFiles: string[] = []): string {
  const folder = join(home, '.agents', 'skills', name)
  mkdirSync(folder, { recursive: true })
  writeFileSync(join(folder, 'SKILL.md'), text)
  for (const file of extraFiles) {
    writeFileSync(join(folder, file), 'mine\n')
  }
  return folder
}

function linkForClaude(name: string): string {
  const link = join(home, '.claude', 'skills', name)
  mkdirSync(join(home, '.claude', 'skills'), { recursive: true })
  symlinkSync(join(home, '.agents', 'skills', name), link, 'dir')
  return link
}

describe('removing Jira data left on this host', () => {
  it("deletes saved credentials and Knotport's own skill copies, and keeps copies the user edited", async () => {
    const sites = join(home, '.knotport', 'jira-sites.json')
    const tokens = join(home, '.knotport', 'jira-tokens')
    const otherCredential = join(home, '.knotport', 'linear-token.enc')
    mkdirSync(tokens, { recursive: true })
    writeFileSync(sites, '{"sites":[]}')
    writeFileSync(join(tokens, 'c2l0ZS0x.enc'), 'sealed')
    writeFileSync(otherCredential, 'sealed')

    // A copy some Knotport build here wrote, as its digest marker records, and its Claude link.
    const knotportText = '---\nname: knotport-jira\n---\n\nKnotport text\n'
    const knotportCopy = writeSkill('knotport-jira', knotportText)
    mkdirSync(
      join(
        home,
        '.agents',
        '.knotport-skill-digests',
        'knotport-jira',
        bundledSkillTextDigest(Buffer.from(knotportText))
      ),
      { recursive: true }
    )
    const knotportLink = linkForClaude('knotport-jira')
    // The user's own notes beside the skill make it theirs; it and its link stay.
    const editedCopy = writeSkill(
      'knotport-jira-tickets',
      '---\nname: knotport-jira-tickets\n---\n\nMy workflow\n',
      ['notes.md']
    )
    const editedLink = linkForClaude('knotport-jira-tickets')

    const result = await removeRetiredJiraHostData({ homeDirectory: home, env: {} })

    expect(existsSync(sites)).toBe(false)
    expect(existsSync(tokens)).toBe(false)
    expect(existsSync(otherCredential)).toBe(true)
    expect(exists(knotportCopy)).toBe(false)
    expect(exists(knotportLink)).toBe(false)
    expect(exists(editedCopy)).toBe(true)
    expect(exists(editedLink)).toBe(true)
    expect(result.removed.sort()).toEqual([knotportCopy, knotportLink].sort())
  })

  it('knows every SKILL.md the released Jira skills ever shipped', async () => {
    const ledger: { skills: Record<string, string[]> } = JSON.parse(
      await readFile(join(__dirname, '../../../resources/skills/released-digests.json'), 'utf8')
    )
    for (const skill of WITHDRAWN_BUNDLED_SKILLS) {
      expect([...skill.releasedDigests].sort()).toEqual([...ledger.skills[skill.name]].sort())
    }
  })
})
