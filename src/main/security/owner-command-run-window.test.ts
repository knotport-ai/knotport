// An owner's signed request that waits for its computer, or comes back after a lost lease, is still theirs.
import { generateKeyPairSync } from 'node:crypto'
import { expect, it } from 'vitest'
import { signOwnerCommandEnvelope } from './owner-command-crypto'
import { OwnerCommandVerifier } from './owner-command-verifier'

const SIGNED_AT = 1_750_000_000
const PAYLOAD = '@Helper write the release notes'

function setUp() {
  const { privateKey, publicKey } = generateKeyPairSync('ed25519')
  const seed = privateKey.export({ format: 'der', type: 'pkcs8' }).subarray(-32).toString('hex')
  const pub = publicKey.export({ format: 'der', type: 'spki' }).subarray(-32).toString('hex')
  const signed = signOwnerCommandEnvelope(
    {
      accountId: 'acct_owner',
      signerDeviceId: 'phone',
      conversationId: 'conversation-1',
      botId: 'bot_1',
      signedAtUnixSecs: SIGNED_AT,
      nonce: '0123456789abcdef0123456789abcdef',
      canonicalPayload: PAYLOAD
    },
    seed
  )
  const verifier = new OwnerCommandVerifier({ initialPinnedKeys: { phone: pub } })
  const verify = (runId: string | undefined, secondsLater: number, payload = PAYLOAD) =>
    verifier.verifyClaimedAgentRun(
      {
        ...(runId ? { run_id: runId } : {}),
        owner_account_id: 'acct_owner',
        conversation_id: 'conversation-1',
        bot_id: 'bot_1',
        frozen_identity: { is_owner_request: true },
        owner_command_signature: {
          signer_device_id: 'phone',
          signed_at_unix_secs: SIGNED_AT,
          nonce: signed.nonce,
          signature: signed.signature
        }
      },
      payload,
      { nowUnixSecs: SIGNED_AT + secondsLater }
    )
  return { verifier, verify }
}

it('accepts a request that waited in the queue for a sleeping computer', () => {
  expect(setUp().verify('run-1', 9 * 60)).toMatchObject({ ok: true, verified: true })
  expect(setUp().verify('run-1', 16 * 60)).toMatchObject({ code: 'timestamp_out_of_window' })
  expect(setUp().verify('run-1', -6 * 60)).toMatchObject({ code: 'timestamp_out_of_window' })
  // A command that names no run waited in no queue.
  expect(setUp().verify(undefined, 9 * 60)).toMatchObject({ code: 'timestamp_out_of_window' })
})

it('lets only the same run verify again, and only with the same words', () => {
  const { verify } = setUp()
  expect(verify('run-1', 5)).toMatchObject({ ok: true })
  expect(verify('run-1', 25 * 60)).toMatchObject({ ok: true })
  expect(verify('run-2', 30)).toMatchObject({ ok: false, code: 'replay_detected' })
  expect(verify(undefined, 30)).toMatchObject({ ok: false, code: 'replay_detected' })
  expect(verify('run-1', 30, 'Delete everything')).toMatchObject({
    ok: false,
    code: 'invalid_signature'
  })
})

it('refuses the same run once its device is no longer trusted', () => {
  const { verifier, verify } = setUp()
  expect(verify('run-1', 5)).toMatchObject({ ok: true })
  verifier.unpinDeviceKey('phone')
  expect(verify('run-1', 10)).toMatchObject({ ok: false, code: 'unpinned_device' })
})
