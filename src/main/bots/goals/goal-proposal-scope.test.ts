import { describe, expect, it } from 'vitest'
import { readGoalBriefingReply } from '../chief-of-staff/goal-briefing-triage'
import { goalProposalScope } from './goal-proposal-scope'

type Scope = Parameters<typeof goalProposalScope>
type Where = Scope[2]['where']

const slackPlace = (name: string): Where => ({ kind: 'channel', source: 'slack', name })
const linearTeam: Where = { kind: 'channel', source: 'linear', name: 'ENG' }
const slackReads = (channel: string, thread?: string) => ({
  adapter: 'slack_cursor' as const,
  target: { channel, ...(thread ? { thread } : {}) }
})
const linearReads = (workspaceId?: string) => ({
  adapter: 'linear_cursor' as const,
  target: { team: 'ENG', ...(workspaceId ? { workspaceId } : {}) }
})

const covering = (...wheres: Where[]): Scope[0] => ({
  scope: {
    repos: wheres.flatMap((where) => (where.kind === 'repo' ? [where.repo] : [])),
    places: wheres.flatMap((where) =>
      where.kind === 'channel' ? [{ source: where.source, id: where.name }] : []
    ),
    worktree: 'isolated'
  }
})
/** What a goal that covers only this place proposes there. */
const keyAt = (where: Where, watched: Scope[1] = [], over: Partial<Scope[2]> = {}): string | null =>
  goalProposalScope(covering(where), watched, { where, actionKind: 'suggest', ...over })

/** Whether a briefing run may bring two bots' proposals, which say the same, as one. */
function merges(one: string | null, other: string | null): boolean {
  const reply = JSON.stringify({ rank: ['R1'], merge: [{ keep: 'R1', also: ['R2'] }] })
  const said = {
    title: 'Mend the slow query',
    actionKind: 'suggest',
    workKind: null,
    assigneeBotId: null,
    seenAt: 0
  } as const
  const verdict = readGoalBriefingReply(reply, [
    { ...said, id: 'p1', botId: 'docs', scopeKey: one },
    { ...said, id: 'p2', botId: 'api', scopeKey: other }
  ])
  return verdict!.merged.length > 0
}

describe('what two bots propose of one place', () => {
  it('is one thing in the same repository, however its name is written', () => {
    const repo = (name: string): Where => ({ kind: 'repo', repo: name })
    expect(merges(keyAt(repo('acme/api')), keyAt(repo('Acme/API')))).toBe(true)
    expect(merges(keyAt(repo('acme/api')), keyAt(repo('acme/web')))).toBe(false)
  })

  it('is told apart by a channel’s id, whose case is part of it', () => {
    const [one, other] = ['C0AB12CD', 'C0AB12CE'].map((name) => keyAt(slackPlace(name)))
    expect(merges(one!, keyAt(slackPlace('C0AB12CD')))).toBe(true)
    expect(merges(one!, other!)).toBe(false)
    // Ids that differ only in case are two places, or no id at all.
    expect(merges(one!, keyAt(slackPlace('C0ab12cd')))).toBe(false)
    expect(merges(keyAt(slackPlace('C0ab12cd')), keyAt(slackPlace('C0ab12cd')))).toBe(false)
  })

  it('is not one thing because two channels have one name', () => {
    expect(merges(keyAt(slackPlace('#releases')), keyAt(slackPlace('#releases')))).toBe(false)
  })

  it('is told apart by the thread each reads', () => {
    const channel = slackPlace('C0AB12CD')
    const inThread = (thread?: string) => keyAt(channel, [slackReads('C0AB12CD', thread)])
    expect(merges(inThread('1718000000.000100'), inThread('1718000000.000100'))).toBe(true)
    expect(merges(inThread('1718000000.000100'), inThread('1718000000.000200'))).toBe(false)
    expect(merges(inThread('1718000000.000100'), inThread())).toBe(false)
    // Read whole and in one thread, it could be about either.
    const both = [slackReads('C0AB12CD'), slackReads('C0AB12CD', '1718000000.000100')]
    expect(keyAt(channel, both)).toBeNull()
  })

  it('is told apart by the Linear workspace, and unproven without one', () => {
    const inWorkspace = (id?: string) => keyAt(linearTeam, [linearReads(id)])
    expect(merges(inWorkspace('ws-Acme'), inWorkspace('ws-Acme'))).toBe(true)
    expect(merges(inWorkspace('ws-Acme'), inWorkspace('ws-acme'))).toBe(false)
    expect(merges(inWorkspace(), inWorkspace())).toBe(false)
    expect(merges(inWorkspace('all'), inWorkspace('all'))).toBe(false)
    expect(keyAt(linearTeam, [linearReads('ws-1'), linearReads('ws-2')])).toBeNull()
  })

  it('is never one thing only because both work on this computer', () => {
    expect(merges(keyAt({ kind: 'local' }), keyAt({ kind: 'local' }))).toBe(false)
  })

  it('is unproven when a goal covers several places and the proposal named none', () => {
    const where: Where = { kind: 'repo', repo: 'acme/api' }
    const goal = covering(where, { kind: 'repo', repo: 'acme/web' })
    const proposal = { where, actionKind: 'suggest' as const }
    expect(goalProposalScope(goal, [], proposal)).toBeNull()
    expect(goalProposalScope(goal, [], { ...proposal, target: 'acme/api' })).toBe(keyAt(where))
  })
})

describe('what a look’s suggestions link to', () => {
  const linked = (link: string) => keyAt({ kind: 'local' }, [], { link })

  it('is one pull request on whichever of its pages', () => {
    expect(
      merges(
        linked('https://github.com/acme/api/pull/12'),
        linked('https://www.github.com/Acme/api/pull/12/files#diff-1')
      )
    ).toBe(true)
    expect(
      merges(
        linked('https://github.com/acme/api/pull/12'),
        linked('https://github.com/acme/api/issues/12')
      )
    ).toBe(false)
  })

  it('is one Linear issue whatever follows its number, in one workspace', () => {
    const issue = (path: string) => linked(`https://linear.app/${path}`)
    expect(merges(issue('acme/issue/ENG-7/slow'), issue('acme/issue/ENG-7'))).toBe(true)
    expect(merges(issue('acme/issue/ENG-7'), issue('other/issue/ENG-7'))).toBe(false)
  })

  it('is only itself anywhere else, and nothing when it can’t be read', () => {
    const page = 'https://docs.example.com/Guide?v=2'
    expect(merges(linked(page), linked(page))).toBe(true)
    expect(merges(linked(page), linked('https://docs.example.com/guide?v=2'))).toBe(false)
    expect(linked('the guide')).toBeNull()
  })

  it.each([
    ['another port', 'https://example.org:8443/jobs/1'],
    ['another protocol', 'http://example.org/jobs/1'],
    ['www before it', 'https://www.example.org/jobs/1'],
    ['another host under it', 'https://ci.example.org/jobs/1'],
    ['an empty part in its path', 'https://example.org//jobs/1'],
    ['an end of its path', 'https://example.org/jobs/1/'],
    ['another case', 'https://example.org/Jobs/1'],
    ['another place on the page', 'https://example.org/jobs/1#log']
  ])('is another service or page with %s', (_what, link) => {
    const job = 'https://example.org/jobs/1'
    expect(merges(linked(job), linked(link))).toBe(false)
    expect(merges(linked(link), linked(link))).toBe(true)
    // Only how it is written: the same address all the same.
    expect(merges(linked(job), linked('HTTPS://Example.org:443/jobs/1'))).toBe(true)
  })

  it('is no pull request or Linear issue on another port of those sites', () => {
    expect(
      merges(
        linked('https://github.com/acme/api/pull/12'),
        linked('https://github.com:8443/acme/api/pull/12')
      )
    ).toBe(false)
    expect(
      merges(
        linked('https://linear.app/acme/issue/ENG-7'),
        linked('http://linear.app/acme/issue/ENG-7')
      )
    ).toBe(false)
  })
})
