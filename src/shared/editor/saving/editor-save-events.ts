export const KNOTPORT_EDITOR_SAVE_DIRTY_FILES_EVENT = 'knotport:editor-save-dirty-files'
export const KNOTPORT_EDITOR_PREPARE_HOT_EXIT_EVENT = 'knotport:editor-prepare-hot-exit'

export type EditorSaveDirtyFilesDetail = {
  claim: () => void
  resolve: () => void
  reject: (message: string) => void
}

export type EditorPrepareHotExitDetail = EditorSaveDirtyFilesDetail
