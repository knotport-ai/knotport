// Arguments too large for one desktopHost request, staged in ordered chunks by the window that
// sends them. Bounded in count, size and idle time, so a vanished window reserves nothing for long.
import { DESKTOP_HOST_MAX_STAGED_ARGS_CHARS } from '../../../shared/desktop-host/desktop-host-staged-args'
import {
  ChunkedUploadRegistry,
  nextChunkedUploadLength
} from '../../native-chat/agent-session-attachments/chunked-upload-registry'

const MAX_STAGED_ARGS = 16
const NOT_FOUND = 'desktop_host_staged_args_not_found'

type StagedArgs = {
  owner: string
  expectedLength: number
  receivedLength: number
  chunks: string[]
}

export class DesktopHostStagedArgs {
  private readonly registry = new ChunkedUploadRegistry<StagedArgs>({
    maxConcurrent: 2,
    ttlMs: 60_000,
    tooManyMessage: 'desktop_host_staged_args_busy',
    notFoundMessage: NOT_FOUND
  })

  start(owner: string, length: number): string {
    if (!Number.isInteger(length) || length <= 0 || length > DESKTOP_HOST_MAX_STAGED_ARGS_CHARS) {
      throw new Error('desktop_host_staged_args_too_large')
    }
    return this.registry.create(() => ({
      owner,
      expectedLength: length,
      receivedLength: 0,
      chunks: []
    }))
  }

  append(owner: string, uploadId: string, offset: number, chunk: string): number {
    const staged = this.owned(owner, uploadId)
    staged.receivedLength = nextChunkedUploadLength(staged, offset, chunk.length, {
      outOfOrder: 'desktop_host_staged_args_out_of_order',
      exceeded: 'desktop_host_staged_args_exceeded'
    })
    staged.chunks.push(chunk)
    // Each chunk restarts the idle period.
    this.registry.begin(uploadId)
    this.registry.settle(uploadId, 'idle')
    return staged.receivedLength
  }

  /** Removes the staged arguments and returns them parsed; a staged set is used at most once. */
  take(owner: string, uploadId: string): unknown[] {
    const staged = this.owned(owner, uploadId)
    this.registry.delete(uploadId)
    if (staged.receivedLength !== staged.expectedLength) {
      throw new Error('desktop_host_staged_args_incomplete')
    }
    const args: unknown = JSON.parse(staged.chunks.join(''))
    if (!Array.isArray(args) || args.length > MAX_STAGED_ARGS) {
      throw new Error('desktop_host_staged_args_invalid')
    }
    return args
  }

  abort(owner: string, uploadId: string): void {
    if (this.registry.peek(uploadId)?.owner === owner) {
      this.registry.delete(uploadId)
    }
  }

  private owned(owner: string, uploadId: string): StagedArgs {
    const staged = this.registry.require(uploadId)
    if (staged.owner !== owner) {
      throw new Error(NOT_FOUND)
    }
    return staged
  }
}
