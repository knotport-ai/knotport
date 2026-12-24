import { describe, expect, it } from 'vitest'
import {
  filterPeopleSlashCommands,
  matchPeopleSlashArgument,
  matchPeopleSlashTrigger,
  parsePeopleSlashCommand,
  peopleSlashAliasMatch,
  peopleSlashAvailability,
  peopleSlashCommandsFor,
  peopleSlashHasNoBots,
  type PeopleSlashContext
} from './people-slash-commands'

const GROUP: PeopleSlashContext = {
  kind: 'group',
  mentionableBots: 2,
  ownBotsHere: 1,
  peerBotsHere: 1,
  localBots: 1,
  privateMode: false,
  documents: true,
  closed: false,
  canInvite: true
}
const DIRECT: PeopleSlashContext = { ...GROUP, kind: 'direct', canInvite: false }

const at = (draft: string) => matchPeopleSlashTrigger(draft, draft.length)

describe('matchPeopleSlashTrigger', () => {
  it('opens only for a `/` at the very start of the draft', () => {
    expect(at('/')).toBe('')
    expect(at('/dis')).toBe('dis')
    expect(at('/Sum')).toBe('Sum')
  })

  it('never opens for paths, URLs, mid-sentence slashes or `//`', () => {
    expect(at('/usr/local/bin')).toBeNull()
    expect(at('/usr/')).toBeNull()
    expect(at('https://example.com/docs')).toBeNull()
    expect(at('see /docs')).toBeNull()
    expect(at('and/or')).toBeNull()
    expect(at('//')).toBeNull()
    expect(at(' /ask')).toBeNull()
    expect(at('/1')).toBeNull()
  })

  it('closes once the caret leaves the command name', () => {
    expect(matchPeopleSlashTrigger('/ask hello', 10)).toBeNull()
    expect(matchPeopleSlashTrigger('/ask hello', 3)).toBe('as')
    expect(matchPeopleSlashTrigger('/sum\nnext line', 4)).toBe('sum')
  })
})

describe('peopleSlashCommandsFor', () => {
  it('lists /private only in 1:1 chats and /invite only in groups', () => {
    const direct = peopleSlashCommandsFor('direct').map((command) => command.id)
    const group = peopleSlashCommandsFor('group').map((command) => command.id)
    expect(direct).toEqual(['ask', 'delegate', 'discuss', 'summarize', 'doc', 'private'])
    expect(group).toEqual(['ask', 'delegate', 'discuss', 'summarize', 'doc', 'invite'])
  })
})

describe('filterPeopleSlashCommands', () => {
  it('ranks name prefixes first, then aliases, then substrings', () => {
    expect(filterPeopleSlashCommands('group', 'd').map((c) => c.id)).toEqual([
      'delegate',
      'discuss',
      'doc'
    ])
    expect(filterPeopleSlashCommands('group', 'recap').map((c) => c.id)).toEqual(['summarize'])
    expect(filterPeopleSlashCommands('direct', 'enc').map((c) => c.id)).toEqual(['private'])
    expect(filterPeopleSlashCommands('direct', 'invite')).toEqual([])
    expect(filterPeopleSlashCommands('group', 'hello')).toEqual([])
  })

  it('says which alias a query found a command by', () => {
    const summarize = peopleSlashCommandsFor('group').find((c) => c.id === 'summarize')!
    expect(peopleSlashAliasMatch(summarize, 'rec')).toBe('recap')
    expect(peopleSlashAliasMatch(summarize, 'sum')).toBeNull()
  })
})

describe('peopleSlashAvailability', () => {
  it('lets every Batch 1 command run in a ready group', () => {
    for (const command of peopleSlashCommandsFor('group')) {
      expect(peopleSlashAvailability(command.id, GROUP)).toEqual({ ready: true })
    }
  })

  it('greys /discuss with its reason instead of downgrading it', () => {
    expect(peopleSlashAvailability('discuss', { ...GROUP, peerBotsHere: 0 })).toEqual({
      ready: false,
      reason: 'needs-second-bot'
    })
    expect(
      peopleSlashAvailability('discuss', { ...GROUP, ownBotsHere: 2, peerBotsHere: 0 })
    ).toEqual({ ready: false, reason: 'needs-peer-bot' })
    expect(
      peopleSlashAvailability('discuss', { ...GROUP, ownBotsHere: 0, peerBotsHere: 2 })
    ).toEqual({ ready: false, reason: 'needs-own-bot' })
    expect(peopleSlashAvailability('discuss', { ...DIRECT, privateMode: true })).toEqual({
      ready: false,
      reason: 'private-mode'
    })
  })

  it('explains /doc while docs are unknown or off, as in a 1:1 chat without them', () => {
    expect(peopleSlashAvailability('doc', { ...DIRECT, documents: null })).toEqual({
      ready: false,
      reason: 'docs-checking'
    })
    expect(peopleSlashAvailability('doc', { ...DIRECT, documents: false })).toEqual({
      ready: false,
      reason: 'docs-off'
    })
  })

  it('needs a Bot for /ask and one of yours on this computer for /summarize', () => {
    expect(peopleSlashAvailability('ask', { ...DIRECT, mentionableBots: 0 })).toEqual({
      ready: false,
      reason: 'needs-bot'
    })
    expect(peopleSlashAvailability('summarize', { ...DIRECT, localBots: 0 })).toEqual({
      ready: false,
      reason: 'needs-local-bot'
    })
    expect(peopleSlashAvailability('ask', { ...GROUP, closed: true })).toEqual({
      ready: false,
      reason: 'closed'
    })
    expect(peopleSlashAvailability('invite', { ...GROUP, canInvite: false })).toEqual({
      ready: false,
      reason: 'cannot-invite'
    })
  })

  it('treats a chat with no Bot at all as one to add a Bot to', () => {
    expect(peopleSlashHasNoBots({ ...DIRECT, mentionableBots: 0, localBots: 0 })).toBe(true)
    expect(peopleSlashHasNoBots({ ...DIRECT, mentionableBots: 0, localBots: 1 })).toBe(false)
  })
})

describe('parsing a command draft', () => {
  it('reads the command and its argument, old names included', () => {
    expect(parsePeopleSlashCommand('group', '/discuss  launch plan ')).toEqual({
      id: 'discuss',
      argument: 'launch plan'
    })
    expect(parsePeopleSlashCommand('group', '/recap')).toEqual({ id: 'summarize', argument: '' })
    expect(parsePeopleSlashCommand('direct', '/DOC Notes')).toEqual({
      id: 'doc',
      argument: 'Notes'
    })
  })

  it('leaves messages and other chats’ commands alone', () => {
    expect(parsePeopleSlashCommand('group', '/usr/local/bin')).toBeNull()
    expect(parsePeopleSlashCommand('group', '/private')).toBeNull()
    expect(parsePeopleSlashCommand('direct', '/invite')).toBeNull()
    expect(parsePeopleSlashCommand('direct', 'hello /ask')).toBeNull()
  })

  it('switches to the argument once the caret is past the name and its space', () => {
    expect(matchPeopleSlashArgument('group', '/discuss ', 9)).toEqual({
      id: 'discuss',
      argument: ''
    })
    expect(matchPeopleSlashArgument('group', '/discuss pricing', 16)).toEqual({
      id: 'discuss',
      argument: 'pricing'
    })
    expect(matchPeopleSlashArgument('group', '/discuss', 8)).toBeNull()
    expect(matchPeopleSlashArgument('group', '/hello there', 12)).toBeNull()
  })
})
