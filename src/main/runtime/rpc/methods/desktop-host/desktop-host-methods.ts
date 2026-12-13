import { LOCAL_RUNTIME_OWNER_PROOF_METHOD } from '../../../../security/local-runtime-owner-proof'
import { getDesktopOwnerCommandSigner } from '../../../../security/owner-command-signer'
import { getRuntimeSourceStamp } from '../../../hosts/platform-probe/host-descriptor'
import {
  invokeCanonicalDesktopHost,
  waitForCanonicalDesktopChange
} from '../../../../core-desktop/canonical-desktop-host'
import {
  DesktopHostInvokeParams,
  DesktopHostLocalInvokeParams,
  DesktopHostLocalOwnerProofParams,
  DesktopHostLocalWatchParams,
  DesktopHostStageArgsAppendParams,
  DesktopHostStageArgsIdParams,
  DesktopHostStageArgsStartParams,
  DesktopHostUnsubscribeParams
} from '../../../../../shared/rpc-contract/desktop-host-params'
import { defineMethod, defineStreamingMethod, type RpcContext } from '../../core'
import { rpcCallerOperationKey } from '../../callers/rpc-caller-identity'
import { DesktopHostStagedArgs } from '../../../../knotportd/desktop-host/desktop-host-staged-args'
import {
  getDesktopIpcHost,
  type DesktopIpcHost
} from '../../../../knotportd/desktop-host/desktop-ipc-host'

let subscriptionSeq = 0
const stagedArgs = new DesktopHostStagedArgs()

/** Staged arguments belong to the connection that sent them. */
function stagingOwner({
  connectionId,
  caller
}: Pick<RpcContext, 'connectionId' | 'caller'>): string {
  return connectionId ?? (caller ? rpcCallerOperationKey(caller) : 'in-process')
}

function host(): DesktopIpcHost {
  const installed = getDesktopIpcHost()
  if (!installed) {
    throw new Error('desktop_host_unavailable')
  }
  return installed
}

function assertLocalOwner({
  caller,
  callerScope
}: Pick<RpcContext, 'caller' | 'callerScope'>): void {
  if (
    process.platform !== 'darwin' ||
    caller?.kind !== 'local-cli' ||
    callerScope?.kind !== 'owner'
  ) {
    throw new Error('The original local runtime is unavailable.')
  }
}

export const DESKTOP_HOST_METHODS = [
  defineMethod({
    name: 'desktopHost.localWatch',
    permission: 'desktop-control',
    share: 'not-shared',
    params: DesktopHostLocalWatchParams,
    handler: async ({ after, accountId }, ctx) => {
      assertLocalOwner(ctx)
      return waitForCanonicalDesktopChange(after, accountId, ctx.signal)
    }
  }),
  defineMethod({
    name: 'desktopHost.localInvoke',
    permission: 'desktop-control',
    share: 'not-shared',
    params: DesktopHostLocalInvokeParams,
    handler: async ({ channel, args, accountId }, ctx) => {
      assertLocalOwner(ctx)
      return invokeCanonicalDesktopHost(channel, args, accountId)
    }
  }),
  defineMethod({
    name: LOCAL_RUNTIME_OWNER_PROOF_METHOD,
    permission: 'desktop-control',
    share: 'not-shared',
    params: DesktopHostLocalOwnerProofParams,
    handler: async ({ nonce }, ctx) => {
      assertLocalOwner(ctx)
      const source = getRuntimeSourceStamp(ctx.runtime)
      const proof =
        source &&
        getDesktopOwnerCommandSigner().proveLocalRuntimeOwner(nonce, {
          sourceId: source.sourceId,
          runtimeId: source.incarnation
        })
      if (!proof) {
        throw new Error('The original local runtime is unavailable.')
      }
      return proof
    }
  }),
  defineMethod({
    name: 'desktopHost.channels',
    permission: 'desktop-control',
    share: 'not-shared',
    params: null,
    handler: async () => ({ channels: host().channels() })
  }),
  defineMethod({
    name: 'desktopHost.invoke',
    permission: 'desktop-control',
    share: 'not-shared',
    params: DesktopHostInvokeParams,
    handler: async ({ channel, args, stagedArgsId }, ctx) =>
      host().invoke(channel, stagedArgsId ? stagedArgs.take(stagingOwner(ctx), stagedArgsId) : args)
  }),
  defineMethod({
    name: 'desktopHost.stageArgs.start',
    permission: 'desktop-control',
    share: 'not-shared',
    params: DesktopHostStageArgsStartParams,
    handler: async ({ length }, ctx) => ({ uploadId: stagedArgs.start(stagingOwner(ctx), length) })
  }),
  defineMethod({
    name: 'desktopHost.stageArgs.append',
    permission: 'desktop-control',
    share: 'not-shared',
    params: DesktopHostStageArgsAppendParams,
    handler: async ({ uploadId, offset, chunk }, ctx) => ({
      received: stagedArgs.append(stagingOwner(ctx), uploadId, offset, chunk)
    })
  }),
  defineMethod({
    name: 'desktopHost.stageArgs.abort',
    permission: 'desktop-control',
    share: 'not-shared',
    params: DesktopHostStageArgsIdParams,
    handler: async ({ uploadId }, ctx) => {
      stagedArgs.abort(stagingOwner(ctx), uploadId)
      return { aborted: true }
    }
  }),
  defineStreamingMethod({
    name: 'desktopHost.events',
    permission: 'desktop-control',
    share: 'not-shared',
    params: null,
    handler: async (_params, { runtime, connectionId }, emit) => {
      const desktop = host()
      await new Promise<void>((resolve) => {
        const unsubscribe = desktop.onBroadcast(({ channel, args }) =>
          emit({ type: 'event', channel, args })
        )
        const subscriptionId = `desktop-host-${connectionId ?? 'inproc'}-${++subscriptionSeq}`
        runtime.registerSubscriptionCleanup(
          subscriptionId,
          () => {
            unsubscribe()
            emit({ type: 'end' })
            resolve()
          },
          connectionId
        )
        emit({ type: 'ready', subscriptionId })
      })
    }
  }),
  defineMethod({
    name: 'desktopHost.unsubscribe',
    permission: 'desktop-control',
    share: 'not-shared',
    params: DesktopHostUnsubscribeParams,
    handler: async ({ subscriptionId }, { runtime }) => {
      runtime.cleanupSubscription(subscriptionId)
      return { unsubscribed: true }
    }
  })
]
