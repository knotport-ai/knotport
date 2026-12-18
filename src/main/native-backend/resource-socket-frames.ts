const MAX_FRAME_BYTES = 256 * 1024

/** Preserve byte boundaries across reads. Only a frame spanning chunks needs a copy. */
export class ResourceSocketFrames {
  private readonly parts: Buffer[] = []
  private buffered = 0

  constructor(private readonly oversized: () => Error) {}

  *read(chunk: Buffer): Generator<Buffer> {
    let start = 0
    while (start < chunk.length) {
      const end = chunk.indexOf(10, start)
      const part = chunk.subarray(start, end === -1 ? chunk.length : end)
      if (this.buffered + part.length >= MAX_FRAME_BYTES) {
        throw this.oversized()
      }
      if (end === -1) {
        this.parts.push(part)
        this.buffered += part.length
        return
      }
      start = end + 1
      if (!this.buffered) {
        yield part
        continue
      }
      this.parts.push(part)
      const frame = Buffer.concat(this.parts, this.buffered + part.length)
      this.parts.length = 0
      this.buffered = 0
      yield frame
    }
  }
}
