// `knotport collab`: what agents in one Project are doing, and what the Project agreed on. The host
// works out who is calling, so nothing here says who.
import type { CollabConsensusView, CollabSignalView } from '../../shared/collab/collab-views'
import {
  getOptionalStringFlag,
  getRepeatedStringFlag,
  getRequiredStringFlag
} from '../arguments/flags'
import type { CommandHandler } from '../dispatch/dispatch'
import { printResult } from '../output/command-result-output'
import { RuntimeClientError } from '../runtime/connection/types'
import { formatConsensus, formatConsensusIndex, formatSignals } from './collab-format'

type SignalSetResult = {
  signal: CollabSignalView
  peers: CollabSignalView[]
  check: 'queued' | 'idle'
}
type ConsensusReadResult = {
  lines: string[]
  more: number
  consensus: CollabConsensusView | null
}
type ConsensusResult = { consensus: CollabConsensusView }

function given(fields: Record<string, string | undefined>): Record<string, string> {
  return Object.fromEntries(
    Object.entries(fields).flatMap(([key, value]) => (value === undefined ? [] : [[key, value]]))
  )
}

export const COLLAB_HANDLERS: Record<string, CommandHandler> = {
  'collab signal set': async ({ flags, client, json }) => {
    const result = await client.call<SignalSetResult>('collab.signal.set', {
      intent: getRequiredStringFlag(flags, 'intent'),
      touching: getRepeatedStringFlag(flags, 'touching'),
      assumes: getRepeatedStringFlag(flags, 'assumes'),
      ...given({ state: getOptionalStringFlag(flags, 'state') })
    })
    printResult(result, json, ({ signal, peers, check }) =>
      [
        `Set ${signal.id}.`,
        peers.length > 0 ? `Also active:\n${formatSignals(peers)}` : 'Nobody else is active.',
        ...(check === 'queued' ? ['Knotport is checking for design conflicts.'] : [])
      ].join('\n')
    )
  },
  'collab signal clear': async ({ client, json }) => {
    const result = await client.call<{ cleared: boolean }>('collab.signal.clear', {})
    printResult(result, json, ({ cleared }) =>
      cleared ? 'Cleared.' : 'There was nothing to clear.'
    )
  },
  'collab signal list': async ({ client, json }) => {
    const result = await client.call<{ signals: CollabSignalView[] }>('collab.signal.list', {})
    printResult(result, json, ({ signals }) => formatSignals(signals))
  },
  'collab consensus read': async ({ flags, client, json }) => {
    const result = await client.call<ConsensusReadResult>(
      'collab.consensus.read',
      given({
        id: getOptionalStringFlag(flags, 'id'),
        search: getOptionalStringFlag(flags, 'search')
      })
    )
    printResult(result, json, ({ lines, more, consensus }) =>
      consensus ? formatConsensus(consensus) : formatConsensusIndex(lines, more)
    )
  },
  'collab consensus propose': async ({ flags, client, json }) => {
    const result = await client.call<ConsensusResult>('collab.consensus.propose', {
      claim: getRequiredStringFlag(flags, 'claim'),
      rejected: getRepeatedStringFlag(flags, 'rejected'),
      ...given({
        why: getOptionalStringFlag(flags, 'why'),
        weight: getOptionalStringFlag(flags, 'weight'),
        supersedes: getOptionalStringFlag(flags, 'supersedes')
      })
    })
    printResult(
      result,
      json,
      ({ consensus }) => `Proposed #${consensus.number}. It takes effect once the owner agrees.`
    )
  },
  'collab consensus challenge': async ({ flags, client, json }) => {
    const id = getOptionalStringFlag(flags, 'id')
    const signalId = getOptionalStringFlag(flags, 'signal')
    if ((id === undefined) === (signalId === undefined)) {
      throw new RuntimeClientError(
        'invalid_argument',
        'Name one consensus id, or one signal with --signal.'
      )
    }
    const result = await client.call<ConsensusResult>('collab.consensus.challenge', {
      because: getRequiredStringFlag(flags, 'because'),
      ...given({ id, signalId, propose: getOptionalStringFlag(flags, 'propose') })
    })
    printResult(
      result,
      json,
      ({ consensus }) =>
        `Conflict #${consensus.number} is waiting for the owner. Hold the part it touches; everything else can continue.`
    )
  }
}
