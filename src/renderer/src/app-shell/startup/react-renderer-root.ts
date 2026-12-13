import { createRoot, type Root } from 'react-dom/client'

type RendererRootHotData = {
  knotportRendererRoot?: Root
}

export function getOrCreateRendererRoot(
  container: HTMLElement,
  hotData?: RendererRootHotData
): Root {
  const existingRoot = hotData?.knotportRendererRoot
  if (existingRoot) {
    return existingRoot
  }
  const root = createRoot(container)
  if (hotData) {
    hotData.knotportRendererRoot = root
  }
  return root
}
