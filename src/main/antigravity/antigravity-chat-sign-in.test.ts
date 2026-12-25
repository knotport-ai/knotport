import { EventEmitter } from 'node:events'
import { PassThrough } from 'node:stream'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { AntigravityChatSignInIntent } from '../../shared/agent-accounts/antigravity/antigravity-account-types'
import { antigravityChatSignIn } from './antigravity-chat-account'
import {
  startAntigravityChatSignIn,
  type AntigravityChatSignInHost
} from './antigravity-chat-sign-in'
import { SIGN_IN_FAILED, SIGNED_IN_BUT_OFFLINE } from './antigravity-sign-in-failure'

const agyRun = vi.hoisted(() => {
  const run: { output: string; code: number | null; spawned: number } = {
    output: '',
    code: 1,
    spawned: 0
  }
  return run
})
vi.mock('@knotport/process-host', () => ({
  spawnProcess: () => {
    agyRun.spawned += 1
    const child = Object.assign(new EventEmitter(), {
      stdout: new PassThrough(),
      stderr: new PassThrough(),
      stdin: new PassThrough(),
      kill: () => true
    })
    setImmediate(() => {
      child.stderr.write(agyRun.output)
      setImmediate(() => child.emit('close', agyRun.code))
    })
    return child
  }
}))

const SESSION_ACTIVE = "Error: unified Google session is active; run 'agy login' to sign in again\n"

function signInHost(sessionsRun?: boolean) {
  const host = {
    agy: vi.fn(async () => ({ command: '/usr/local/bin/agy', env: { SSH_CLIENT: 'test' } })),
    beforeSignedIn: vi.fn(),
    signedIn: vi.fn(async () => {}),
    ...(sessionsRun === undefined ? {} : { sessionsRun: vi.fn(async () => sessionsRun) })
  } satisfies AntigravityChatSignInHost
  return host
}

async function settledFlow(host: AntigravityChatSignInHost, intent: AntigravityChatSignInIntent) {
  const { flowId } = startAntigravityChatSignIn(host, 'owner', intent)
  await vi.waitFor(() => {
    const flow = antigravityChatSignIn.get().value.flow
    expect(flow?.flowId === flowId && !['starting', 'waiting'].includes(flow.phase)).toBe(true)
  })
  // The flow releases its slot once agy's exit is handled.
  await new Promise((resolve) => setTimeout(resolve, 0))
  return antigravityChatSignIn.get().value
}

beforeEach(() => {
  antigravityChatSignIn.set({ auth: 'signedOut', flow: null })
  agyRun.output = SESSION_ACTIVE
  agyRun.code = 1
  agyRun.spawned = 0
})

describe('Sign in while agy already holds its Google login', () => {
  it('asks a new session and, when it runs, reports signed in so the chat moves on', async () => {
    const host = signInHost(true)
    const state = await settledFlow(host, 'signIn')
    expect(host.sessionsRun).toHaveBeenCalledTimes(1)
    expect(state).toMatchObject({ auth: 'signedIn', flow: { phase: 'signedIn' } })
    expect(host.beforeSignedIn).toHaveBeenCalledTimes(1)
    expect(host.signedIn).toHaveBeenCalledWith('signIn')
  })

  it('says the network, not the sign-in, is at fault when that session still cannot run', async () => {
    const host = signInHost(false)
    const state = await settledFlow(host, 'signIn')
    expect(state.flow).toMatchObject({ phase: 'failed', error: SIGNED_IN_BUT_OFFLINE })
    expect(state.flow?.error).not.toBe(SIGN_IN_FAILED)
    expect(host.signedIn).not.toHaveBeenCalled()
  })

  it('leaves adding another account, and any other refusal, to the failure it names', async () => {
    const adding = signInHost(true)
    const added = await settledFlow(adding, 'changeAccount')
    expect(adding.sessionsRun).not.toHaveBeenCalled()
    expect(added.flow).toMatchObject({ phase: 'failed', error: SIGN_IN_FAILED })

    agyRun.output = 'Error: access_denied\n'
    const refused = signInHost(true)
    const state = await settledFlow(refused, 'signIn')
    expect(refused.sessionsRun).not.toHaveBeenCalled()
    expect(state.flow).toMatchObject({
      phase: 'failed',
      error: 'Google sign-in for Antigravity was not approved. Start sign-in again.'
    })
  })

  it('signs in as before when agy accepts the login', async () => {
    agyRun.output = ''
    agyRun.code = 0
    const host = signInHost(false)
    const state = await settledFlow(host, 'signIn')
    expect(host.sessionsRun).not.toHaveBeenCalled()
    expect(state).toMatchObject({ auth: 'signedIn', flow: { phase: 'signedIn' } })
  })
})
