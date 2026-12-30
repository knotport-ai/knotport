import {
  botScope,
  type BotScope,
  type ScopeHostRepo,
  type ScopePeerSources,
  type ScopeSources,
  type ScopeWorkspace
} from './bot-scope'

/** A bot whose sources say nothing yet, but for what a test gives it. */
export const scopeSources = (over: Partial<ScopeSources> = {}): ScopeSources => ({
  soul: null,
  memory: null,
  goals: [],
  focus: '',
  bound: [],
  linked: [],
  workspaces: [],
  items: [],
  requests: [],
  ...over
})

export const scopePeer = (
  name: string,
  over: Partial<ScopePeerSources> = {}
): ScopePeerSources => ({
  name,
  soul: null,
  goals: [],
  focus: '',
  bound: [],
  linked: [],
  coordinates: false,
  inHand: [],
  ...over
})

export const scopeRepo = (repo: string, ...names: string[]): ScopeHostRepo => ({
  repo,
  names: [repo.split('/')[1]!, ...names]
})

export const testScope = (
  own: Partial<ScopeSources> = {},
  peers: readonly ScopePeerSources[] = [],
  host: readonly ScopeHostRepo[] = [],
  open: readonly ScopeWorkspace[] = []
): BotScope => botScope(scopeSources(own), peers, host, open)
