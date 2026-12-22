// What `knotport collab` gets back: the parts of a signal or an entry other agents may see.
import type { ConsensusEntry } from './consensus-types'
import type { WorkSignal } from './work-signal'

export type CollabSignalView = Pick<
  WorkSignal,
  'id' | 'label' | 'intent' | 'touching' | 'assumes' | 'state' | 'updatedAt'
> & { mine: boolean }

export type CollabConsensusView = Pick<
  ConsensusEntry,
  'id' | 'number' | 'state' | 'weight' | 'claim' | 'why' | 'rejected' | 'keptNote' | 'updatedAt'
> & {
  conflict: {
    question: string
    why: string
    proposal: string | null
    sides: { label: string; stance: string }[]
  } | null
}
