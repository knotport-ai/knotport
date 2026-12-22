// What agents can do with their Project's shared context. Deciding is not here: agreeing, settling,
// withdrawing and downgrading are the owner's and exist only in the app window.
import type { CollabConsensusView, CollabSignalView } from '../../../../shared/collab/collab-views'
import type { ConsensusEntry } from '../../../../shared/collab/consensus-ledger'
import {
  byConsensusUse,
  consensusIndexLines,
  consensusLine
} from '../../../../shared/collab/consensus-render'
import type { WorkSignal } from '../../../../shared/collab/work-signal'
import {
  CollabConsensusChallengeParams,
  CollabConsensusProposeParams,
  CollabConsensusReadParams,
  CollabNoParams,
  CollabProjectParams,
  CollabSignalSetParams
} from '../../../../shared/rpc-contract/collab-params'
import { collabServiceOf } from '../../../collab/collab-runtime'
import { ConsensusError } from '../../../collab/consensus-store'
import { defineMethod, InvalidArgumentError } from '../core'
import { collabCaller, collabWriter } from './collab-caller'

/** What another agent needs to know about a signal; pane keys and addresses stay on the host. */
function signalView(signal: WorkSignal, paneKey: string): CollabSignalView {
  const { id, label, intent, touching, assumes, state, updatedAt } = signal
  return {
    id,
    label,
    intent,
    touching,
    assumes,
    state,
    updatedAt,
    mine: signal.paneKey === paneKey
  }
}

function consensusView(entry: ConsensusEntry): CollabConsensusView {
  const { id, number, state, weight, claim, why, rejected, keptNote, updatedAt, challenge } = entry
  return {
    id,
    number,
    state,
    weight,
    claim,
    why,
    rejected,
    keptNote,
    updatedAt,
    conflict:
      state === 'conflicting' && challenge
        ? {
            question: challenge.question,
            why: challenge.why,
            proposal: challenge.proposal,
            sides: challenge.parties.map(({ label, stance }) => ({ label, stance }))
          }
        : null
  }
}

function refusable<T>(run: () => T): T {
  try {
    return run()
  } catch (error) {
    throw error instanceof ConsensusError ? new InvalidArgumentError(error.message) : error
  }
}

function matches(entry: ConsensusEntry, search: string): boolean {
  const wanted = search.toLowerCase()
  return [entry.claim, entry.why, entry.keptNote, ...entry.rejected].some((text) =>
    text?.toLowerCase().includes(wanted)
  )
}

const access = { permission: 'workspace', share: 'not-shared' } as const

export const COLLAB_METHODS = [
  defineMethod({
    name: 'collab.signal.set',
    ...access,
    params: CollabSignalSetParams,
    handler: (params, context) => {
      const caller = collabWriter(context)
      const { signal, peers, check } = collabServiceOf(context.runtime).setSignal(caller, params)
      return {
        signal: signalView(signal, caller.paneKey),
        peers: peers.map((peer) => signalView(peer, caller.paneKey)),
        check
      }
    }
  }),
  defineMethod({
    name: 'collab.signal.clear',
    ...access,
    params: CollabNoParams,
    handler: (_params, context) => ({
      cleared: collabServiceOf(context.runtime).clearSignal(collabWriter(context))
    })
  }),
  defineMethod({
    name: 'collab.signal.list',
    ...access,
    params: CollabProjectParams,
    handler: ({ project }, context) => {
      const caller = collabCaller(context, project)
      const signals = caller ? collabServiceOf(context.runtime).signals.list(caller.project.id) : []
      return { signals: signals.map((signal) => signalView(signal, caller?.paneKey ?? '')) }
    }
  }),
  defineMethod({
    name: 'collab.consensus.read',
    ...access,
    params: CollabConsensusReadParams,
    handler: (params, context) => {
      const caller = collabCaller(context, params.project)
      if (!caller) {
        return { lines: [], more: 0, consensus: null }
      }
      const service = collabServiceOf(context.runtime)
      const { id, search } = params
      if (id !== undefined) {
        const entry = refusable(() => service.cite(caller, id))
        return { lines: [], more: 0, consensus: consensusView(entry) }
      }
      const folded = service.consensus.read(caller.project.id)
      const nowMs = Date.now()
      if (search === undefined) {
        return { ...consensusIndexLines(folded, { nowMs }), consensus: null }
      }
      const found = folded.entries.filter((entry) => matches(entry, search)).sort(byConsensusUse)
      return {
        lines: found.map((entry) => `${consensusLine(entry, nowMs)} [${entry.state}]`),
        more: 0,
        consensus: null
      }
    }
  }),
  defineMethod({
    name: 'collab.consensus.propose',
    ...access,
    params: CollabConsensusProposeParams,
    handler: ({ project, ...proposal }, context) => {
      const caller = collabWriter(context, project)
      const entry = refusable(() => collabServiceOf(context.runtime).propose(caller, proposal))
      return { consensus: consensusView(entry) }
    }
  }),
  defineMethod({
    name: 'collab.consensus.challenge',
    ...access,
    params: CollabConsensusChallengeParams,
    handler: ({ id, signalId, because, propose }, context) => {
      const caller = collabWriter(context)
      const target = signalId === undefined ? { consensus: id ?? '' } : { signal: signalId }
      const entry = refusable(() =>
        collabServiceOf(context.runtime).challenge(caller, { target, because, propose })
      )
      return { consensus: consensusView(entry) }
    }
  })
] as const
