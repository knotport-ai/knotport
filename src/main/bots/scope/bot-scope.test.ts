// What a bot looks after is worked out from its own words and work, so the same bot with another memory
// looks after something else, and no list anywhere says what it may not read.
import { describe, expect, it } from 'vitest'
import { GoalScopeSchema, type Goal } from '../../../shared/bots/bot-goals'
import { scopePeer, scopeRepo, testScope } from './bot-scope.test-fixture'

const HOST = [
  scopeRepo('acme/api', 'Storefront API'),
  scopeRepo('acme/longctx'),
  scopeRepo('acme/ui')
]
const RESEARCH = 'You read around a question and turn ideas into tests.'
const goal = (over: Partial<Goal>): Pick<Goal, 'title' | 'intent' | 'scope'> => ({
  title: 'Releases',
  intent: 'Say when one is blocked.',
  scope: GoalScopeSchema.parse({}),
  ...over
})
const reposOf = (...args: Parameters<typeof testScope>) =>
  testScope(...args).repos.map(({ repo, grounds }) => [repo, grounds])

describe('what a bot looks after', () => {
  it('is no repository at all while nothing of its own names one, however many the computer has', () => {
    const scope = testScope(
      { soul: RESEARCH, memory: '- Prefers short papers.\n- The dip is worst at the middle.' },
      [],
      HOST
    )
    expect(scope.repos).toEqual([])
    expect(scope.purpose).toBe('You read around a question and turn ideas into tests.')
  })

  it('takes up a repository once its memory turns to it, and lets go of it when the memory does', () => {
    const own = { soul: RESEARCH }
    expect(reposOf({ ...own, memory: '- The sweep lives in acme/longctx.' }, [], HOST)).toEqual([
      ['acme/longctx', ['memory']]
    ])
    expect(reposOf({ ...own, memory: '- The sweep is over.' }, [], HOST)).toEqual([])
  })

  it('reads each of its sources, and puts the surest first', () => {
    const scope = reposOf(
      {
        soul: 'You look after acme/ui.',
        memory: 'See https://github.com/Acme/Notes/issues/4 and other/lib#12.',
        goals: [goal({ scope: GoalScopeSchema.parse({ repos: ['acme/api'] }) })],
        bound: ['acme/bound'],
        workspaces: [{ id: 'w1', repo: 'acme/work', title: 'try it' }],
        items: [{ number: 3, title: 'Fix it', status: 'working', repos: ['acme/items'] }],
        requests: ['Can you look at acme/longctx today?']
      },
      [],
      HOST
    )
    expect(scope).toEqual([
      ['acme/bound', ['bound']],
      ['acme/api', ['goals']],
      ['acme/ui', ['profile']],
      ['acme/notes', ['memory']],
      ['other/lib', ['memory']],
      ['acme/work', ['workspaces']],
      ['acme/items', ['items']],
      ['acme/longctx', ['requests']]
    ])
  })

  it('knows a repository by what people call it, and only where that name stands by itself', () => {
    expect(reposOf({ memory: 'The storefront API is slow on Mondays.' }, [], HOST)).toEqual([
      ['acme/api', ['memory']]
    ])
    // A script written without spaces puts its own characters right beside the name.
    expect(reposOf({ memory: '\u5546api\u5e93' }, [], HOST)).toEqual([['acme/api', ['memory']]])
    for (const memory of ['Rapid tests only.', 'api-docs moved.', 'src/api/index.ts']) {
      expect(reposOf({ memory }, [], [scopeRepo('acme/api')]), memory).toEqual([])
    }
    // Two letters are a word more often than a name.
    expect(reposOf({ memory: 'The ui is fine.' }, [], [scopeRepo('acme/ui')])).toEqual([])
  })

  it('takes what its owner wrote for its Look around as its own words', () => {
    expect(reposOf({ focus: 'Reviews in acme/api' }, [], HOST)).toEqual([['acme/api', ['goals']]])
  })
})

describe('beside the other bots', () => {
  const api = scopePeer('Api', { soul: 'You look after acme/api.' })

  it('names what each other bot looks after, and nothing of its memory', () => {
    const { peers } = testScope(
      { soul: RESEARCH },
      [
        scopePeer('Api', {
          soul: 'You look after acme/api.',
          bound: ['acme/bound'],
          inHand: ['acme/api#15']
        })
      ],
      HOST
    )
    expect(peers).toEqual([
      {
        name: 'Api',
        purpose: 'You look after acme/api.',
        repos: ['acme/bound', 'acme/api'],
        linked: [],
        inHand: ['acme/api#15'],
        coordinates: false
      }
    ])
  })

  it('leaves another bot’s repository to it when only a passing word or a request names it', () => {
    expect(reposOf({ memory: 'Asked Api about the api once.' }, [api], HOST)).toEqual([])
    expect(reposOf({ requests: ['Is acme/api still red?'] }, [api], HOST)).toEqual([])
    expect(
      reposOf({ workspaces: [{ id: 'w', repo: 'acme/api', title: 'peek' }] }, [api], HOST)
    ).toEqual([])
  })

  it('shares one that its own profile, goals or memory name in full, and says with whom', () => {
    expect(testScope({ memory: 'I benchmark acme/api.' }, [api], HOST).repos).toEqual([
      { repo: 'acme/api', grounds: ['memory'], others: ['Api'] }
    ])
  })

  it('takes nothing from anyone for a coordinator, which is tied to everything', () => {
    const chief = scopePeer('Chief', { soul: 'You watch acme/api.', coordinates: true })
    expect(testScope({ memory: 'The api is mine.' }, [chief], HOST).repos).toEqual([
      { repo: 'acme/api', grounds: ['memory'], others: [] }
    ])
  })

  it('offers open workspaces nobody has only in repositories it is about itself', () => {
    const open = [
      { id: 'w1', repo: 'acme/longctx', title: 'sweep' },
      { id: 'w2', repo: 'acme/api', title: 'slow query' },
      { id: 'w3', repo: null, title: 'notes' }
    ]
    const own = { memory: 'The sweep is in acme/longctx; I also benchmark acme/api.' }
    expect(testScope(own, [api], HOST, open).unclaimed.map(({ id }) => id)).toEqual(['w1'])
    // Having worked there once is no claim to what others left open there.
    const passing = { workspaces: [{ id: 'own', repo: 'acme/longctx', title: 'mine' }] }
    expect(testScope(passing, [api], HOST, open).unclaimed).toEqual([])
  })
})
