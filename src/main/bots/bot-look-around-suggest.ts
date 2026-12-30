// What a look suggests and what its owner does with it: one suggestion for one piece of work, which Start or
// Dismiss ends once.
import { randomUUID } from 'node:crypto'
import type { GoalWorkKind } from '../../shared/bots/bot-goals'
import {
  linkCarriesCredential,
  suggestionSource,
  SUGGESTION_LIMITS
} from '../../shared/bots/bot-look-around'
import { containsSecretLike } from '../../shared/crash-reporting/crash-report-redaction'
import {
  continuable,
  DISMISSED_FOR_MS,
  type BotLookState,
  type LookAroundRun,
  type StoredSuggestion,
  type SuggestionStatus
} from './bot-look-around-state'
import { isOneSuggestion, suggestionRevision, suggestionThing } from './bot-suggestion-identity'
import { isWebLink } from './goals/goal-link'
import type { Sighting } from './goals/goal-same-work'

export type SuggestInput = {
  title: string
  why: string
  ask: string
  link?: string
  workKind?: GoalWorkKind
  assigneeBotId?: string
  /** What the host found it to be about, by what its link shows now. */
  sighting?: Sighting
}

export type SuggestOutcome =
  /** `replaces`: the one it was listed as until now. `kept`: that one stands as it was. */
  | { ok: true; suggestion: StoredSuggestion; replaces?: string; kept?: true }
  | { ok: false; refusal: string }

export const SUGGEST_REFUSALS = {
  notALook: 'Only a look-around run can suggest next steps.',
  full: `You already suggested ${SUGGESTION_LIMITS.perRun} this time. Stop here.`,
  repeated: 'Already suggested in this run.',
  dismissed: 'They dismissed this recently. Don’t suggest it again, in any wording.',
  secret: 'The request looks like it contains a credential. Leave secrets out of suggestions.',
  link: 'The link must be the http(s) address of a page.'
} as const

function inRun(state: BotLookState, sessionId: string): LookAroundRun | undefined {
  return state.runs.find((run) => run.sessionId === sessionId)
}

export function suggest(
  state: BotLookState,
  sessionId: string,
  input: SuggestInput,
  now: number,
  /** What it was listed as asks its owner somewhere already, so that stands however it is said now. */
  shown = false
): { state: BotLookState; outcome: SuggestOutcome } {
  const refuse = (refusal: string) => ({ state, outcome: { ok: false as const, refusal } })
  const run = inRun(state, sessionId)
  if (!run || (run.endedAt !== undefined && !continuable(state, run))) {
    return refuse(SUGGEST_REFUSALS.notALook)
  }
  const thisRun = state.suggestions.filter((entry) => entry.runSessionId === sessionId)
  const same = (entry: StoredSuggestion): boolean => isOneSuggestion(entry, input)
  if (thisRun.some(same)) {
    return refuse(SUGGEST_REFUSALS.repeated)
  }
  if (thisRun.length >= SUGGESTION_LIMITS.perRun) {
    return refuse(SUGGEST_REFUSALS.full)
  }
  if (
    state.dismissals.some(
      (entry) => isOneSuggestion(entry, input) && now - entry.at <= DISMISSED_FOR_MS
    )
  ) {
    return refuse(SUGGEST_REFUSALS.dismissed)
  }
  if (
    containsSecretLike(`${input.title}\n${input.why}\n${input.ask}`) ||
    (input.link !== undefined && linkCarriesCredential(input.link))
  ) {
    return refuse(SUGGEST_REFUSALS.secret)
  }
  if (input.link !== undefined && !isWebLink(input.link)) {
    return refuse(SUGGEST_REFUSALS.link)
  }
  const source = suggestionSource(input.link)
  const fields = {
    title: input.title,
    why: input.why,
    ask: input.ask,
    ...(input.link ? { link: input.link } : {}),
    ...(source ? { source } : {}),
    ...(input.workKind ? { workKind: input.workKind } : {}),
    ...(input.assigneeBotId ? { assigneeBotId: input.assigneeBotId } : {}),
    ...(input.sighting ? { sighting: input.sighting } : {}),
    runSessionId: sessionId
  }
  const earlier = state.suggestions.find((entry) => entry.status === 'open' && same(entry))
  if (earlier && (shown || suggestionRevision(earlier) === suggestionRevision(input))) {
    const suggestion = { ...earlier, runSessionId: sessionId }
    const suggestions = state.suggestions.map((entry) => (entry === earlier ? suggestion : entry))
    return { state: { ...state, suggestions }, outcome: { ok: true, suggestion, kept: true } }
  }
  // An id says one thing for good: what its owner may be looking at never comes to mean something else. Said
  // in other words it takes the earlier one's place and age, so on screen it neither moves nor reads as new.
  const suggestion: StoredSuggestion = {
    id: randomUUID(),
    createdAt: earlier?.createdAt ?? now,
    status: 'open',
    ...fields
  }
  const suggestions = earlier
    ? state.suggestions.flatMap((entry) =>
        entry === earlier
          ? [{ ...earlier, status: 'replaced' as const, resolvedAt: now }, suggestion]
          : [entry]
      )
    : [...state.suggestions, suggestion]
  return {
    state: { ...state, suggestions },
    outcome: { ok: true, suggestion, ...(earlier ? { replaces: earlier.id } : {}) }
  }
}

/** Names the proposal that stands for a suggestion, and what exactly that is about where it was made for it. */
export const standsFor = (
  state: BotLookState,
  id: string,
  proposalId: string,
  sighting?: Sighting
): BotLookState => ({
  ...state,
  suggestions: state.suggestions.map((entry) =>
    entry.id === id ? { ...entry, proposalId, ...(sighting ? { sighting } : {}) } : entry
  )
})

export type ResolveOutcome =
  | { ok: true; suggestion: StoredSuggestion }
  | {
      ok: false
      refusal: 'not_found' | 'already_started' | 'already_dismissed' | 'no_longer_listed'
    }

/** Start or Dismiss moves a suggestion out of open exactly once, as does something that already covers it
 *  (`replaced`), which nobody passed on. */
export function resolve(
  state: BotLookState,
  id: string,
  to: Exclude<SuggestionStatus, 'open'>,
  now: number
): { state: BotLookState; outcome: ResolveOutcome } {
  const entry = state.suggestions.find((candidate) => candidate.id === id)
  if (!entry) {
    return { state, outcome: { ok: false, refusal: 'not_found' } }
  }
  if (entry.status !== 'open') {
    const refusal =
      entry.status === 'started'
        ? 'already_started'
        : entry.status === 'dismissed'
          ? 'already_dismissed'
          : 'no_longer_listed'
    return { state, outcome: { ok: false, refusal } }
  }
  const resolved = { ...entry, status: to, resolvedAt: now }
  const dismissals =
    to === 'dismissed'
      ? [
          ...state.dismissals.filter((dismissal) => !isOneSuggestion(dismissal, entry)),
          {
            title: entry.title,
            key: suggestionThing(entry),
            ...(entry.workKind ? { workKind: entry.workKind } : {}),
            ...(entry.assigneeBotId ? { assigneeBotId: entry.assigneeBotId } : {}),
            ...(entry.sighting ? { sighting: entry.sighting } : {}),
            at: now
          }
        ]
      : state.dismissals
  return {
    state: {
      ...state,
      suggestions: state.suggestions.map((candidate) =>
        candidate.id === id ? resolved : candidate
      ),
      dismissals
    },
    outcome: { ok: true, suggestion: resolved }
  }
}
