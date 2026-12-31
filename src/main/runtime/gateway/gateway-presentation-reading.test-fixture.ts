// What a phone makes of a presentation: the rows it draws, and why it could not draw one.
import type { GatewayPresentation } from './gateway-presentation-types'
import type { GatewayThread } from './gateway-thread-reader'

/** A page's worth of a phone's rows: each fold as the ids in it, each other row by its own. */
export type DrawnRow = { row: string } | { fold: string[] }

/** The rows a phone draws: updates and answered asks that follow one another fold, from two on. */
export function drawnRows(presentation: Pick<GatewayPresentation, 'rows'>): DrawnRow[] {
  const drawn: DrawnRow[] = []
  let fold: string[] = []
  const settle = (): void => {
    if (fold.length > 0) {
      drawn.push(fold.length > 1 ? { fold } : { row: fold[0]! })
    }
    fold = []
  }
  for (const { id, type } of presentation.rows) {
    if (type === 'row') {
      settle()
      drawn.push({ row: id })
    } else {
      fold.push(id)
    }
  }
  settle()
  return drawn
}

const record = (value: unknown): Record<string, unknown> =>
  typeof value === 'object' && value !== null ? { ...value } : {}

/** Why a phone can't draw `messages` from this presentation; empty when it can. */
export function presentationFaults(
  messages: GatewayThread['messages'],
  presentation: unknown
): string[] {
  const { version, rows, omitted } = record(presentation)
  if (version !== 1 || !Array.isArray(rows) || !Array.isArray(omitted)) {
    return ['version']
  }
  const flat = messages.filter(({ kind }) => kind !== 'update_group').map(({ id }) => id)
  const faults = new Set<string>()
  const told = new Set<unknown>(omitted)
  for (const row of rows.map(record)) {
    const { id, type, sourceIds, ref, inline } = row
    if (!Array.isArray(sourceIds) || sourceIds.length === 0 || sourceIds[0] !== id) {
      faults.add('source')
      continue
    }
    for (const source of sourceIds) {
      faults.add(told.has(source) ? 'twice' : '')
      told.add(source)
    }
    if (type === 'row') {
      faults.add((ref === undefined) === (inline === undefined) ? 'ref or inline' : '')
      faults.add(ref !== undefined && !flat.some((message) => message === ref) ? 'ref' : '')
    } else if (type === 'update') {
      faults.add(row.update === undefined ? 'member' : '')
    } else {
      faults.add(type === 'answered' && Array.isArray(row.asks) ? '' : 'type')
    }
  }
  faults.add(flat.every((id) => told.has(id)) ? '' : 'missing')
  faults.delete('')
  return [...faults]
}
