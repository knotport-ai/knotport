import { useEffect, useMemo, useRef } from 'react'
import DOMPurify from 'dompurify'
import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import { remarkNumericTableColumns } from '@/lib/markdown/remark-numeric-table-columns'
import { useTranslate } from '@/i18n/use-translate'
import { CsvViewer, ImageViewer, MediaViewer } from '@/components/editor/editor-lazy-views'
import { hasMarkdownExtension } from '@/components/editor/markdown/link-routing/markdown-internal-links'
import { isHtmlFilePath } from '@/components/terminal-pane/links/files/local-html-file-destinations'
import type { RuntimeReadableFileContent } from '@/runtime/files/runtime-file-client-types'
import { filePreviewForPath } from '../../../../../shared/file-preview/file-preview-kind'

export function BrowserFilePreviewContent({
  path,
  name,
  content,
  onClose
}: {
  path: string
  name: string
  content: RuntimeReadableFileContent
  onClose: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const preview = filePreviewForPath(name)
  if (preview?.kind === 'pdf' || preview?.kind === 'image') {
    return (
      <ImageViewer
        filePath={path}
        mimeType={preview.mimeType}
        content={content.content}
        svgSource={
          !content.isBinary && preview.mimeType === 'image/svg+xml' ? content.content : undefined
        }
        src={content.mediaUrl}
        byteSize={content.size}
      />
    )
  }
  if (content.mediaUrl && preview && (preview.kind === 'audio' || preview.kind === 'video')) {
    return <MediaViewer src={content.mediaUrl} mimeType={preview.mimeType} filePath={path} />
  }
  if (content.isBinary) {
    return (
      <p className="m-auto px-6 text-sm text-muted-foreground">
        {t('browser.filePreview.unsupported', 'Preview is unavailable for this file type.')}
      </p>
    )
  }
  if (isHtmlFilePath(name)) {
    return <SandboxedHtmlPreview code={content.content} onClose={onClose} />
  }
  if (/\.[ct]sv$/i.test(name)) {
    return <CsvViewer content={content.content} filePath={name} />
  }
  if (hasMarkdownExtension(name)) {
    return (
      <div className="reading-prose scrollbar-sleek min-h-0 flex-1 overflow-auto px-6 py-5 text-sm">
        <div className="markdown-body mx-auto max-w-[38em]">
          <ReactMarkdown
            remarkPlugins={[remarkGfm, remarkNumericTableColumns]}
            skipHtml
            disallowedElements={['img', 'a']}
            unwrapDisallowed
          >
            {content.content}
          </ReactMarkdown>
        </div>
      </div>
    )
  }
  return (
    <pre className="scrollbar-sleek min-h-0 flex-1 overflow-auto px-6 py-5 text-xs whitespace-pre-wrap">
      {content.content}
    </pre>
  )
}

function SandboxedHtmlPreview({ code, onClose }: { code: string; onClose: () => void }) {
  const t = useTranslate()
  const frame = useRef<HTMLIFrameElement>(null)
  const srcDoc = useMemo(() => {
    // The opaque-origin frame permits only this Escape relay. No document scripts or network resources.
    const nonce = btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(16))))
    const body = DOMPurify.sanitize(code, {
      WHOLE_DOCUMENT: true,
      USE_PROFILES: { html: true, svg: true, svgFilters: true },
      FORBID_TAGS: ['script', 'meta', 'base', 'form', 'iframe', 'frame', 'object', 'embed'],
      FORBID_ATTR: ['nonce', 'target', 'href', 'xlink:href', 'formaction', 'srcset', 'ping']
    })
    return `<!doctype html><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'; script-src 'nonce-${nonce}'; base-uri 'none'; form-action 'none'">
<script nonce="${nonce}">document.addEventListener('keydown', e => {
  if (e.key === 'Escape' && !e.isComposing && !e.defaultPrevented) {
    e.preventDefault();
    parent.postMessage('close-file-preview', '*');
  }
});</script>${body}`
  }, [code])
  useEffect(() => {
    const receive = (event: MessageEvent) => {
      if (event.source === frame.current?.contentWindow && event.data === 'close-file-preview') {
        onClose()
      }
    }
    window.addEventListener('message', receive)
    return () => window.removeEventListener('message', receive)
  }, [onClose])

  return (
    <iframe
      ref={frame}
      title={t('components.native-chat.htmlPreview', 'HTML preview')}
      sandbox="allow-scripts"
      referrerPolicy="no-referrer"
      srcDoc={srcDoc}
      className="block min-h-0 w-full flex-1 border-0 bg-white"
      style={{ colorScheme: 'light' }}
    />
  )
}
