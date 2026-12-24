import type { KpUiBlock } from '../document/kp-ui-document'
import { KpUiBlockCompiler } from './kp-ui-block-compiler'

/**
 * Compiles a block whose source is handed over whole each time, as a rendered message has it. A
 * source that only grew costs no more than what it grew by.
 */
export class KpUiBlockReader {
  private compiler: KpUiBlockCompiler
  private source = ''
  private settled = false
  private block: KpUiBlock

  constructor(private readonly index: number) {
    this.compiler = new KpUiBlockCompiler(index)
    this.block = this.compiler.snapshot()
  }

  /** `settled` says no more of the source will arrive. */
  read(source: string, settled: boolean): KpUiBlock {
    if (source === this.source && settled === this.settled) {
      return this.block
    }
    if (this.settled || !source.startsWith(this.source)) {
      this.compiler = new KpUiBlockCompiler(this.index)
      this.source = ''
    }
    this.compiler.push(source.slice(this.source.length))
    if (settled) {
      this.compiler.end()
    }
    this.source = source
    this.settled = settled
    this.block = this.compiler.snapshot()
    return this.block
  }
}
