import {
  renderPluginEventPayloadMembers,
  renderPluginHostMethodMembers
} from '../authoring/plugin-host-typings'

/** Markers around the generated region of resources/plugins/declarative/knotport.d.ts. */
export const KNOTPORT_HOST_TYPINGS_BEGIN = '  // <generated: host methods, from plugin-host-api.ts>'
export const KNOTPORT_HOST_TYPINGS_END = '  // </generated>'

/** The panel's host methods as `HostMethods`, from the same generator as `.knotport/types/knotport-host`. */
export function renderKnotportHostTypings(): string {
  return [
    KNOTPORT_HOST_TYPINGS_BEGIN,
    '  export type HostMethods = {',
    `${renderPluginHostMethodMembers('    ', { surface: 'panel', compact: true }).trimEnd()}`,
    '  }',
    '  /** Workspace and agent events `on(event)` delivers, with the read capability of their domain. */',
    '  export type PluginEvents = {',
    `${renderPluginEventPayloadMembers('    ').trimEnd()}`,
    '  }',
    KNOTPORT_HOST_TYPINGS_END
  ].join('\n')
}

/** `file` with its generated region replaced; throws when the markers are missing. */
export function spliceKnotportHostTypings(file: string): string {
  const begin = file.indexOf(KNOTPORT_HOST_TYPINGS_BEGIN)
  const end = file.indexOf(KNOTPORT_HOST_TYPINGS_END, begin)
  if (begin === -1 || end === -1) {
    throw new Error('knotport.d.ts lacks the generated host-method markers')
  }
  return (
    file.slice(0, begin) +
    renderKnotportHostTypings() +
    file.slice(end + KNOTPORT_HOST_TYPINGS_END.length)
  )
}
