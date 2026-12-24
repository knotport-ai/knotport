import { isBrowserPreviewDocument } from '@/components/browser-pane/file-popup/browser-file-preview'
import { useTranslate } from '@/i18n/use-translate'
import { useUiLanguageRevision } from '@/i18n/use-ui-language-revision'
import { createContext, useContext, useState, useMemo, type ReactNode } from 'react'
import { Copy, Eye } from '@/components/icons/motion-line-icons'
import {
  chatCopyFileAttribute,
  copyChatAttachmentFromMenu
} from '@/lib/clipboard/attachments/chat-attachment-copy'
import {
  FileAttachment,
  type FileAttachmentAction,
  type FileAttachmentTone
} from '../../files/FileAttachment'
import { FileAttachmentList } from '../../files/FileAttachmentList'
import type { RuntimeFileOperationArgs } from '@/runtime/files/runtime-file-client-types'
import {
  nativeChatAttachmentPaths,
  chatTextAttachmentName,
  isAbsoluteChatPath,
  isChatAttachmentStorePath
} from '../../../../../../shared/native-chat/attachments/native-chat-text-attachment-references'
import { createNativeChatFileHref } from '../../../../../../shared/native-chat/file-access/native-chat-href-routing'
import {
  useNativeChatFileOpen,
  useNativeChatLinkClick
} from '../../links/actions/native-chat-link-click-context'
import type { NativeChatFileOpener } from '../../links/actions/use-native-chat-file-link-click'
import { NativeChatAttachmentPreview } from '../files/NativeChatAttachmentPreview'
import { NativeChatMarkdownImageOwnerContext } from '../images/native-chat-markdown-image-owner'
import { nativeChatProseWithoutAttachments } from './native-chat-attachment-prose'
import { nativeChatLocalCopyFile } from './native-chat-local-copy-file'
import { handleChatAttachmentClick, isChatAttachmentHtmlPage } from './native-chat-attachment-click'

/** Opens a chat attachment: a stored file or live paste in its preview, any other file as a chat file link. */
export type NativeChatAttachmentOpen = {
  canOpen: (path: string) => boolean
  open: (path: string, text?: string) => void
}

export const NativeChatAttachmentOpener = createContext<NativeChatAttachmentOpen | null>(null)

export function NativeChatTextAttachmentScope({
  enabled,
  children
}: {
  enabled: boolean
  children: ReactNode
}) {
  return enabled ? (
    <StructuredAttachmentScope>{children}</StructuredAttachmentScope>
  ) : (
    <>{children}</>
  )
}

export function chatAttachmentBrowserPreview(
  fileOpen: NativeChatFileOpener | undefined,
  path: string
): (() => void) | null {
  if (!fileOpen || !isBrowserPreviewDocument(path)) {
    return null
  }
  const href = createNativeChatFileHref(path, 'literal')
  return fileOpen.destinationFor(href) === 'file-preview-popup'
    ? () => fileOpen.open(href, { destination: 'file-preview-popup' })
    : null
}

function openAsChatFile(fileOpen: NativeChatFileOpener, path: string): void {
  const href = createNativeChatFileHref(path, 'literal')
  fileOpen.open(href, { destination: fileOpen.destinationFor(href) })
}

function StructuredAttachmentScope({ children }: { children: ReactNode }) {
  const imageOwner = useContext(NativeChatMarkdownImageOwnerContext)
  const context = imageOwner?.runtimeContext ?? null
  const visible = imageOwner?.isVisible ?? true
  const owner = JSON.stringify(context)
  const fileOpen = useNativeChatFileOpen()
  const [selection, setSelection] = useState<{
    owner: string
    path: string
    text?: string
  } | null>(null)
  // Only the preview retires when its chat hides or changes owner; the editor stays mounted.
  if (selection && (selection.owner !== owner || !visible)) {
    setSelection(null)
  }
  const selected = visible && selection?.owner === owner ? selection : null
  const opener = useMemo<NativeChatAttachmentOpen>(
    () => ({
      canOpen: (path) =>
        isChatAttachmentStorePath(path)
          ? context !== null
          : Boolean(fileOpen && isAbsoluteChatPath(path)),
      open: (path, text) => {
        if (!visible) {
          return
        }
        const openBrowserPreview =
          text === undefined && chatAttachmentBrowserPreview(fileOpen, path)
        if (openBrowserPreview) {
          openBrowserPreview()
        } else if (text !== undefined || isChatAttachmentStorePath(path)) {
          setSelection({ owner, path, text })
        } else if (fileOpen) {
          openAsChatFile(fileOpen, path)
        }
      }
    }),
    [context, fileOpen, owner, visible]
  )
  return (
    <NativeChatAttachmentOpener.Provider value={opener}>
      {children}
      {selected ? (
        <NativeChatAttachmentPreview
          key={JSON.stringify([selected.path, context])}
          {...selected}
          target={context?.target ?? null}
          runtimeContext={context}
          onClose={() => setSelection(null)}
        />
      ) : null}
    </NativeChatAttachmentOpener.Provider>
  )
}

function AttachmentButton({
  path,
  layout,
  tone,
  runtimeContext
}: {
  path: string
  layout: 'standalone' | 'embedded'
  tone: FileAttachmentTone
  runtimeContext?: RuntimeFileOperationArgs | null
}) {
  const t = useTranslate()
  useUiLanguageRevision()
  const [open, setOpen] = useState(false)
  const opener = useContext(NativeChatAttachmentOpener)
  const fileOpen = useNativeChatFileOpen()
  const onLinkClick = useNativeChatLinkClick()
  const visible = useContext(NativeChatMarkdownImageOwnerContext)?.isVisible ?? true
  const name = chatTextAttachmentName(
    path,
    t('components.native-chat.composer.pastedTextLabel', 'Pasted text')
  )
  if (open && !visible) {
    setOpen(false)
  }
  const stored = isChatAttachmentStorePath(path)
  const openPreview = stored
    ? opener
      ? opener.canOpen(path)
        ? () => opener.open(path)
        : null
      : () => setOpen(true)
    : null
  const openFile = !stored
    ? opener?.canOpen(path)
      ? () => opener.open(path)
      : fileOpen
        ? () => openAsChatFile(fileOpen, path)
        : null
    : null
  const isHtmlPage = isChatAttachmentHtmlPage(path, onLinkClick)
  const openBrowserPreview = chatAttachmentBrowserPreview(fileOpen, path)
  const canOpen = Boolean(
    openBrowserPreview || openPreview || openFile || isHtmlPage || (stored && onLinkClick)
  )
  const actionLabel =
    openBrowserPreview || (openPreview && !isHtmlPage)
      ? t('components.native-chat.attachment.preview', 'Preview attachment')
      : t('auto.components.terminal.pane.TerminalLinkActionPopover.openFile', 'Open file')
  const copyFile = nativeChatLocalCopyFile(path, runtimeContext)
  const actions: FileAttachmentAction[] = []
  if (layout === 'standalone') {
    const preview = openBrowserPreview ?? (isHtmlPage ? null : openPreview)
    if (preview) {
      actions.push({
        name: t('collaboration.files.preview', 'Preview {{name}}', { name }),
        icon: Eye,
        run: () => (visible ? preview() : undefined)
      })
    }
    if (copyFile && chatCopyFileAttribute(copyFile)) {
      actions.push({
        name: t('collaboration.files.copy', 'Copy {{name}}', { name }),
        icon: Copy,
        run: () => void copyChatAttachmentFromMenu(copyFile, 'file')
      })
    }
  }
  return (
    <>
      <FileAttachment
        layout={layout}
        tone={tone}
        name={name}
        iconName={path}
        copyFile={copyFile}
        actions={actions}
        open={
          canOpen
            ? {
                label: actionLabel,
                // The full name alongside what a click does.
                title: `${actionLabel}: ${name}`,
                onOpen: (event) => {
                  if (!visible) {
                    return
                  }
                  handleChatAttachmentClick(event, {
                    path,
                    onLinkClick,
                    openPreview,
                    openFile,
                    openBrowserPreview
                  })
                }
              }
            : null
        }
      />
      {open && visible ? (
        <NativeChatAttachmentPreview
          path={path}
          target={runtimeContext?.target ?? null}
          runtimeContext={runtimeContext}
          onClose={() => setOpen(false)}
        />
      ) : null}
    </>
  )
}

/** The files a message names, one under another where they are the whole message, otherwise in lines. */
export function NativeChatAttachmentFiles({
  paths,
  layout,
  tone,
  runtimeContext,
  className
}: {
  paths: readonly string[]
  layout: 'standalone' | 'embedded'
  tone: FileAttachmentTone
  runtimeContext?: RuntimeFileOperationArgs | null
  className?: string
}): React.JSX.Element | null {
  if (paths.length === 0) {
    return null
  }
  return (
    <FileAttachmentList layout={layout} fileCount={paths.length} className={className}>
      {paths.map((path) => (
        <AttachmentButton
          key={JSON.stringify([path, runtimeContext])}
          path={path}
          layout={layout}
          tone={tone}
          runtimeContext={runtimeContext}
        />
      ))}
    </FileAttachmentList>
  )
}

export function NativeChatTextAttachments({
  content,
  structured,
  tone = 'canvas',
  runtimeContext,
  className = 'mt-2',
  renderText
}: {
  content: string
  structured: boolean
  tone?: FileAttachmentTone
  runtimeContext?: RuntimeFileOperationArgs | null
  className?: string
  renderText: (text: string) => ReactNode
}) {
  const { paths, words } = useMemo(() => {
    const found = structured ? nativeChatAttachmentPaths(content) : []
    return { paths: found, words: nativeChatProseWithoutAttachments(content, found) }
  }, [content, structured])
  return (
    <>
      {renderText(words)}
      <NativeChatAttachmentFiles
        paths={paths}
        layout="embedded"
        tone={tone}
        runtimeContext={runtimeContext}
        className={className}
      />
    </>
  )
}
