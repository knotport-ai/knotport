import { useCallback } from 'react'
import { useOverlayLayer } from '@/components/ui/overlay-layer-context'
import { useAppStore } from '@/store/index'
import type { RenderedMermaidDiagram } from './MermaidBlock'

/** Opens a rendered diagram in the full-window pan and zoom viewer, above the floating layer (say an
 *  Activity item's popover) the diagram is drawn in, although the viewer renders at the app root. */
export function useMermaidDiagramExpand(): (diagram: RenderedMermaidDiagram) => void {
  const openModal = useAppStore((s) => s.openModal)
  const layer = useOverlayLayer()
  return useCallback(
    (diagram: RenderedMermaidDiagram) =>
      openModal('diagram-viewer', layer > 0 ? { ...diagram, overlayLayer: layer } : diagram),
    [openModal, layer]
  )
}
