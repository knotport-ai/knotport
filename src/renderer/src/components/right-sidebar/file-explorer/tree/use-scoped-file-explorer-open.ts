// Routes file activation inside a scoped FileExplorer (e.g. People/Group chat Files tab) to an inline preview handler.
import { useCallback } from 'react'
import { basename } from '@/lib/path'
import type { FileExplorerRowProjection } from './file-explorer-row-projection'
import type { TreeNode } from './file-explorer-types'

export function useScopedFileExplorerOpen<
  TParams extends { filePath: string; relativePath: string },
  TOptions
>(
  openFile: (params: TParams, options?: TOptions) => void,
  rowProjection: FileExplorerRowProjection,
  onOpenFile?: (node: TreeNode) => void
): (params: TParams, options?: TOptions) => void {
  return useCallback(
    (params: TParams, options?: TOptions) => {
      if (!onOpenFile) {
        openFile(params, options)
        return
      }
      const fallback: TreeNode = {
        name: basename(params.filePath),
        path: params.filePath,
        relativePath: params.relativePath,
        isDirectory: false,
        depth: 0
      }
      onOpenFile(rowProjection.getRowByPath(params.filePath) ?? fallback)
    },
    [onOpenFile, openFile, rowProjection]
  )
}
