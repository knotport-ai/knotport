import { toast } from 'sonner'
import type { RepoIcon } from '../../../../../../shared/repository/appearance/repo-icon'
import { useMountedRef } from '@/hooks/useMountedRef'
import { useTranslate } from '@/i18n/use-translate'
import { repoIconPickFailureText } from './repo-icon-pick-failure-text'

/** Image-sourced repo icons (uploaded PNG), shared by Settings and the project card. */
export function useRepositoryIconImagePicks(
  onSetIcon: (repoIcon: RepoIcon | null) => void,
  options?: {
    /** Takes over the too-large toast, for callers that show the size error inline. */
    onTooLarge?: () => void
  }
): {
  uploadImage: () => Promise<void>
} {
  const t = useTranslate()
  const mountedRef = useMountedRef()

  const uploadImage = async (): Promise<void> => {
    try {
      const result = await window.api.shell.pickRepoIconImage()
      if (!result || !mountedRef.current) {
        return
      }
      if ('error' in result) {
        if (result.errorCode === 'tooLarge' && options?.onTooLarge) {
          options.onTooLarge()
          return
        }
        toast.error(repoIconPickFailureText(result))
        return
      }
      onSetIcon({ type: 'image', src: result.dataUrl, source: 'upload', label: result.fileName })
    } catch (error) {
      toast.error(
        error instanceof Error
          ? error.message
          : t(
              'auto.components.settings.RepositoryIconPicker.868c5c9b56',
              'Failed to import repo icon'
            )
      )
    }
  }

  return { uploadImage }
}
