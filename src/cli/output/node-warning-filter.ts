import type { EventEmitter } from 'node:events'

const filtered = new WeakSet<EventEmitter>()

/** Node prints an ExperimentalWarning on stderr when the CLI loads an experimental module such as
 *  node:sqlite; agents reading the output would have to filter it themselves. Wrap the listeners
 *  that print warnings so these are dropped and every other warning still prints. Warnings already
 *  queued (Node emits them on the next tick) pass through the wrapped listeners too. */
export function suppressExperimentalWarnings(target: EventEmitter = process): void {
  if (filtered.has(target)) {
    return
  }
  filtered.add(target)
  const printers = target.listeners('warning')
  target.removeAllListeners('warning')
  for (const listener of printers) {
    target.on('warning', (warning: unknown) => {
      if (!(warning instanceof Error && warning.name === 'ExperimentalWarning')) {
        Reflect.apply(listener, target, [warning])
      }
    })
  }
}
