import { defineMethod, defineStreamingMethod, type RpcContext } from '../core'
import { rpcCallerOperationKey } from '../callers/rpc-caller-identity'
import type { KnotportServerSignIn } from '../../../knotport-profiles/knotport-server-sign-in'
import { resolveKnotportServerSignIn } from '../../../knotport-profiles/knotport-server-sign-in-slot'
import {
  KnotportAccountSelectOrgParams,
  KnotportAccountSignInCompleteParams,
  KnotportAccountSignInFlowParams,
  KnotportAccountSignInStartParams,
  KnotportAccountSignInWaitParams,
  KnotportAccountUnsubscribeParams
} from '../../../../shared/rpc-contract/knotport-account-params'

// Per-process counter: same-millisecond subscriptions must not evict each other's cleanup.
let subscriptionSeq = 0

async function server(): Promise<KnotportServerSignIn> {
  const installed = await resolveKnotportServerSignIn()
  if (!installed) {
    throw new Error('Signing in to Knotport is not available on this host. Update Knotport on it.')
  }
  return installed
}

function flowOwner({ caller }: Pick<RpcContext, 'caller'>): string {
  if (!caller) {
    throw new Error('This client cannot sign this host in.')
  }
  return rpcCallerOperationKey(caller)
}

// `workspace`: anyone who can run commands here could run the sign-in in a terminal anyway.
export const KNOTPORT_ACCOUNT_METHODS = [
  defineMethod({
    name: 'knotportAccount.status',
    permission: 'workspace',
    share: 'not-shared',
    params: null,
    handler: async () => (await server()).status()
  }),
  defineMethod({
    name: 'knotportAccount.signIn.start',
    permission: 'workspace',
    share: 'not-shared',
    params: KnotportAccountSignInStartParams,
    handler: async ({ reauthenticate, approveInBrowser }, ctx) =>
      (await server()).startSignIn(flowOwner(ctx), reauthenticate ? 'reauthenticate' : 'sign-in', {
        approveInBrowser
      })
  }),
  defineMethod({
    name: 'knotportAccount.signIn.wait',
    permission: 'workspace',
    share: 'not-shared',
    params: KnotportAccountSignInWaitParams,
    handler: async ({ flowId, afterRevision }, ctx) =>
      (await server()).waitSignIn(flowOwner(ctx), flowId, afterRevision, ctx.signal)
  }),
  defineMethod({
    name: 'knotportAccount.signIn.complete',
    permission: 'workspace',
    share: 'not-shared',
    params: KnotportAccountSignInCompleteParams,
    handler: async ({ flowId, code, state, redirectUri }, ctx) =>
      (await server()).completeSignIn(flowOwner(ctx), flowId, { code, state, redirectUri })
  }),
  defineMethod({
    name: 'knotportAccount.signIn.cancel',
    permission: 'workspace',
    share: 'not-shared',
    params: KnotportAccountSignInFlowParams,
    handler: async ({ flowId }, ctx) => (await server()).cancelSignIn(flowOwner(ctx), flowId)
  }),
  defineMethod({
    name: 'knotportAccount.selectOrg',
    permission: 'workspace',
    share: 'not-shared',
    params: KnotportAccountSelectOrgParams,
    handler: async ({ orgId }) => (await server()).selectOrg(orgId)
  }),
  defineMethod({
    name: 'knotportAccount.signOut',
    permission: 'workspace',
    share: 'not-shared',
    params: null,
    handler: async () => (await server()).signOut()
  }),
  defineStreamingMethod({
    name: 'knotportAccount.subscribe',
    permission: 'workspace',
    share: 'not-shared',
    params: null,
    handler: async (_params, { runtime, connectionId }, emit) => {
      const account = await server()
      await new Promise<void>((resolve) => {
        const unsubscribe = account.onChanged((status) => emit({ type: 'status', status }))
        const subscriptionId = `knotport-account-${connectionId ?? 'inproc'}-${++subscriptionSeq}`
        runtime.registerSubscriptionCleanup(
          subscriptionId,
          () => {
            unsubscribe()
            emit({ type: 'end' })
            resolve()
          },
          connectionId
        )
        emit({ type: 'ready', subscriptionId, status: account.status() })
      })
    }
  }),
  defineMethod({
    name: 'knotportAccount.unsubscribe',
    permission: 'workspace',
    share: 'not-shared',
    params: KnotportAccountUnsubscribeParams,
    handler: async ({ subscriptionId }, { runtime }) => {
      runtime.cleanupSubscription(subscriptionId)
      return { unsubscribed: true }
    }
  })
]
