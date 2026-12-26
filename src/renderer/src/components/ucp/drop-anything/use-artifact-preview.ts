// Keeps the live envelope preview of whatever was dropped: each new source or prose edit asks the
// app to extract again (debounced), and an answer to an older request never replaces a newer one.
import { useEffect, useRef, useState } from 'react'
import type { ArtifactPreviewView } from '../../../../../shared/network/artifact-preview-view'
import {
  networkArtifactRpc,
  type ArtifactProse,
  type ArtifactSourceInput
} from '../network-artifact-rpc'

const DEBOUNCE_MS = 250

export type ArtifactPreviewState = {
  preview: ArtifactPreviewView | null
  loading: boolean
  error: unknown
}

export function useArtifactPreview(
  source: ArtifactSourceInput | null,
  prose: ArtifactProse,
  extract: typeof networkArtifactRpc.extract = networkArtifactRpc.extract
): ArtifactPreviewState {
  const [state, setState] = useState<ArtifactPreviewState>({
    preview: null,
    loading: false,
    error: null
  })
  const seq = useRef(0)
  const { title, summary, versionLabel } = prose

  useEffect(() => {
    if (!source) {
      setState({ preview: null, loading: false, error: null })
      return
    }
    const mine = ++seq.current
    setState((prev) => ({ ...prev, loading: true, error: null }))
    const timer = setTimeout(() => {
      const prose: ArtifactProse = {
        ...(title?.trim() ? { title: title.trim() } : {}),
        ...(summary?.trim() ? { summary: summary.trim() } : {}),
        ...(versionLabel?.trim() ? { versionLabel: versionLabel.trim() } : {})
      }
      extract(source, prose).then(
        (preview) => {
          if (mine === seq.current) {
            setState({ preview, loading: false, error: null })
          }
        },
        (error: unknown) => {
          if (mine === seq.current) {
            setState({ preview: null, loading: false, error })
          }
        }
      )
    }, DEBOUNCE_MS)
    return () => clearTimeout(timer)
  }, [source, title, summary, versionLabel, extract])

  return state
}
