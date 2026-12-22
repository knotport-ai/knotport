import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { COLLAB_COMMAND_SPECS } from '../../cli/specs/collab'
import type { ConsensusChallenge, ConsensusParty } from './consensus-types'
import {
  adjacentNotice,
  conclusionNotice,
  conflictCardContext,
  conflictCardTitle,
  conflictNotice,
  conflictOptions,
  conflictRefusal,
  divergenceClaim
} from './conflict-choices'

const read = (path: string): string => readFileSync(join(process.cwd(), path), 'utf8')

const party = (label: string): ConsensusParty => ({
  kind: 'signal',
  id: label,
  label,
  stance: 'It is 22 long',
  paneKey: null,
  address: null,
  taskId: null
})
const challenge: ConsensusChallenge = {
  question: 'How long is a host id?',
  why: 'Only one can hold.',
  boundary: 'validation',
  proposal: 'Accept both',
  parties: [party('Claude'), party('Codex')],
  refs: [],
  pairKey: 'pair',
  fingerprint: 'print'
}

const localeWords = (locale: string): string =>
  JSON.stringify(
    JSON.parse(read(`src/renderer/src/i18n/locales/${locale}.json`)).people.sidebar.consensus
  )

/** Everything a person or an agent reads about consensus. Error text lives in the listed sources. */
const COPY: Record<string, string> = {
  'command help': JSON.stringify(COLLAB_COMMAND_SPECS),
  'agent guide': read('skill-guides/knotport-cli/references/collab.md'),
  'decision card and notices': JSON.stringify([
    conflictCardTitle(challenge),
    conflictCardContext(challenge),
    conflictOptions(challenge),
    divergenceClaim(challenge),
    conflictNotice(1, challenge.question),
    conflictRefusal(1, challenge.question),
    conclusionNotice(1, 'it is 22 long.'),
    adjacentNotice('Both touch host ids.')
  ]),
  'en sidebar': localeWords('en'),
  'zh sidebar': localeWords('zh'),
  'zh-Hant sidebar': localeWords('zh-Hant'),
  ...Object.fromEntries(
    [
      'src/cli/collab/collab.ts',
      'src/cli/collab/collab-format.ts',
      'src/main/collab/collab-raised-conflicts.ts',
      'src/main/collab/collab-conflict-gate.ts',
      'src/main/collab/consensus-store.ts',
      'src/main/runtime/rpc/methods/collab-caller.ts',
      'src/main/runtime/rpc/methods/collab.ts',
      'src/shared/rpc-contract/collab-params.ts',
      'src/shared/collab/consensus-render.ts',
      'src/renderer/src/components/conversations/ConversationHomeConsensusSection.tsx'
    ].map((path) => [path, read(path)])
  )
}

describe('what people and agents read about consensus', () => {
  it.each(Object.entries(COPY))('keeps to Project and Group in the %s', (_where, text) => {
    expect(text.length).toBeGreaterThan(0)
    expect(text).not.toMatch(/\bspaces?\b/i)
    expect(text).not.toMatch(/✨|sparkles/i)
  })
})
