import type { Row } from '../../../../../../shared/sidebar-list/row-types'
import type { HostSectionRow } from '../../../../../../shared/sidebar-list/hosts/host-section-rows'

/** A project with one workspace takes one line: its heading gives way to the workspace's row, which then
 *  shows the project's picture and name. A folded heading stays, one line already. */
export function withSoleWorkspaceProjectLines<T extends Row | HostSectionRow>(rows: T[]): T[] {
  let lines: T[] | null = null
  for (let index = 0; index < rows.length; index += 1) {
    const row = rows[index]
    const only = rows[index + 1]
    const after = rows[index + 2]
    if (
      row.type === 'header' &&
      row.icon.kind === 'project' &&
      row.repo !== undefined &&
      row.hostRepos === undefined &&
      only?.type === 'item' &&
      only.sectionKey === row.key &&
      only.depth === 0 &&
      only.lineageChildCount === 0 &&
      (after === undefined || after.type === 'header' || after.type === 'host-header')
    ) {
      lines ??= rows.slice(0, index)
      lines.push({ ...only, projectLine: true })
      index += 1
      continue
    }
    lines?.push(row)
  }
  return lines ?? rows
}
