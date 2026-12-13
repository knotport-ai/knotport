import { describe, expect, it } from 'vitest'
import type {
  NearbyPeopleApi,
  NearbySnapshot
} from '../../../../../shared/conversations/nearby-people'
import { clientNearbySource } from './nearby-source'

function snapshot(revision: number, state: NearbySnapshot['state']): NearbySnapshot {
  return { revision, state, expiresAt: null, rows: [], requests: [] }
}

/** Main's API with the read and the pushes under the test's control. */
function controlledApi() {
  let push: (next: NearbySnapshot) => void = () => {}
  const reads: ((next: NearbySnapshot) => void)[] = []
  const api: NearbyPeopleApi = {
    snapshot: () => new Promise((resolve) => reads.push(resolve)),
    onChanged: (listener) => {
      push = listener
      return () => {}
    },
    setVisible: async () => ({ ok: true }),
    request: async () => ({ ok: true }),
    decide: async () => ({ ok: true })
  }
  return { api, push: (next: NearbySnapshot) => push(next), reads }
}

const settle = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0))

describe('clientNearbySource', () => {
  it('shows the newest revision whichever of the read and the pushes lands first', async () => {
    const main = controlledApi()
    const source = clientNearbySource(main.api)
    source.subscribe(() => {})

    main.push(snapshot(5, 'visible'))
    main.push(snapshot(4, 'starting'))
    expect(source.getSnapshot()?.state).toBe('visible')

    // The first read was sent before revision 5 arrived and answers late with revision 3.
    main.reads[0]!(snapshot(3, 'off'))
    await settle()
    expect(source.getSnapshot()?.revision).toBe(5)

    // After an account change main may restart its revisions; a read with no push since replaces.
    source.resync()
    main.reads[1]!(snapshot(1, 'off'))
    await settle()
    expect(source.getSnapshot()).toMatchObject({ revision: 1, state: 'off' })
  })
})
