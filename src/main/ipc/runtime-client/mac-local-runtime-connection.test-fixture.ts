import { randomBytes } from 'node:crypto'
import { constants, type Stats } from 'node:fs'
import { lstat, open } from 'node:fs/promises'
import { dirname } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { isProcessRunning } from '../../../cli/runtime/connection/runtime-pid-liveness'
import { sendRequest } from '../../../cli/runtime/connection/transport'
import {
  getRuntimeMetadataPath,
  type RuntimeMetadata
} from '../../../shared/remote-runtime/bootstrap/runtime-bootstrap'
import type {
  RuntimeOrchestrationEnvelope,
  RuntimeRpcResponse
} from '../../../shared/remote-runtime/rpc/runtime-rpc-envelope'
import { errnoCodeOrUnknown } from '../../../shared/errors/errno-code'
import { daemonSocketDirIsTrusted } from '../../daemon/endpoint/publication/daemon-socket-endpoint-path'
import { createRuntimeTransportMetadata } from '../../runtime/rpc/server/runtime-rpc-socket-metadata'
import {
  LOCAL_RUNTIME_OWNER_PROOF_METHOD,
  verifyLocalRuntimeOwnerProof,
  type LocalRuntimeOwnerProof
} from '../../security/local-runtime-owner-proof'

export type MacLocalRuntimeConnection = {
  runtimeId: string
  call<T>(
    method: string,
    params?: unknown,
    envelope?: RuntimeOrchestrationEnvelope
  ): Promise<RuntimeRpcResponse<T>>
}

const isOwnerPrivate = (entry: Stats, uid: number) =>
  entry.uid === uid && (entry.mode & 0o077) === 0

async function readOwnerMetadata(path: string, uid: number): Promise<RuntimeMetadata | null> {
  const file = await open(
    path,
    constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK
  ).catch((error: unknown) => {
    if (errnoCodeOrUnknown(error) === 'ENOENT') {
      return null
    }
    throw error
  })
  if (!file) {
    return null
  }
  try {
    const entry = await file.stat()
    const parent = await lstat(dirname(path))
    if (
      !isOwnerPrivate(parent, uid) ||
      !parent.isDirectory() ||
      !isOwnerPrivate(entry, uid) ||
      !entry.isFile() ||
      entry.nlink !== 1 ||
      entry.size > 16_384
    ) {
      throw new Error('The original runtime metadata must be private to this macOS user.')
    }
    const buffer = Buffer.alloc(16_385)
    const { bytesRead } = await file.read(buffer)
    if (bytesRead > 16_384) {
      throw new Error('The original runtime metadata is too large.')
    }
    const metadata: RuntimeMetadata = JSON.parse(buffer.subarray(0, bytesRead).toString('utf8'))
    if (
      !metadata ||
      !Number.isSafeInteger(metadata.pid) ||
      metadata.pid <= 0 ||
      typeof metadata.runtimeId !== 'string' ||
      !metadata.runtimeId ||
      typeof metadata.authToken !== 'string' ||
      !metadata.authToken ||
      !Array.isArray(metadata.transports)
    ) {
      throw new Error('The original runtime metadata is incomplete.')
    }
    return metadata
  } finally {
    await file.close()
  }
}

async function socketIdentity(endpoint: string, uid: number): Promise<Stats> {
  if (!daemonSocketDirIsTrusted(endpoint)) {
    throw new Error('The original runtime socket directory is untrusted.')
  }
  const entry = await lstat(endpoint)
  if (!isOwnerPrivate(entry, uid) || !entry.isSocket()) {
    throw new Error('The original runtime socket must be private to this macOS user.')
  }
  return entry
}

export async function connectFixtureMacLocalRuntime(options: {
  originalUserDataPath: string
  pinnedHostKey: string
  /** Launches the independently admitted original executable in windowless mode. */
  startOriginalOwner: () => Promise<void>
  signal?: AbortSignal
}): Promise<MacLocalRuntimeConnection> {
  const uid = process.getuid?.()
  if (
    process.platform !== 'darwin' ||
    uid === undefined ||
    !/^[A-Za-z0-9_-]{43}$/.test(options.pinnedHostKey)
  ) {
    throw new Error('A pinned original runtime is required for this macOS user.')
  }
  const path = getRuntimeMetadataPath(options.originalUserDataPath)
  let metadata = await readOwnerMetadata(path, uid)
  if (!metadata || !isProcessRunning(metadata.pid)) {
    options.signal?.throwIfAborted()
    await options.startOriginalOwner()
    const deadline = performance.now() + 30_000
    do {
      await delay(100, undefined, { signal: options.signal })
      metadata = await readOwnerMetadata(path, uid)
    } while ((!metadata || !isProcessRunning(metadata.pid)) && performance.now() < deadline)
  }
  options.signal?.throwIfAborted()
  if (!metadata || !isProcessRunning(metadata.pid)) {
    throw new Error('The original local runtime did not start.')
  }
  const { runtimeId, pid } = metadata
  const transport = createRuntimeTransportMetadata(
    options.originalUserDataPath,
    pid,
    'darwin',
    runtimeId
  )
  if (
    !metadata.transports.some(
      (candidate) => candidate?.kind === 'unix' && candidate.endpoint === transport.endpoint
    )
  ) {
    throw new Error('The runtime did not publish the expected local socket.')
  }
  const authority = { ...metadata, transports: [transport] }
  const identity = await socketIdentity(transport.endpoint, uid)
  const nonce = randomBytes(32).toString('hex')
  const response = await sendRequest<LocalRuntimeOwnerProof>(
    authority,
    LOCAL_RUNTIME_OWNER_PROOF_METHOD,
    { nonce },
    5_000
  )
  if (
    !response.ok ||
    response._meta.runtimeId !== runtimeId ||
    !response.result ||
    !verifyLocalRuntimeOwnerProof(nonce, options.pinnedHostKey, runtimeId, response.result)
  ) {
    throw new Error('The local runtime could not prove it is the original owner.')
  }
  options.signal?.throwIfAborted()
  const { sourceId } = response.result
  return {
    runtimeId,
    async call<T>(method: string, params?: unknown, envelope?: RuntimeOrchestrationEnvelope) {
      const current = await socketIdentity(transport.endpoint, uid)
      if (current.dev !== identity.dev || current.ino !== identity.ino) {
        throw new Error('The verified local runtime socket changed.')
      }
      return sendRequest<T>(authority, method, params, 60_000, envelope, { sourceId, runtimeId })
    }
  }
}
