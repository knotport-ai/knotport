import { createElement } from 'react'
import type { LucideIcon } from 'lucide-react'
import { FileTypeIcon } from '@/components/icons/FileTypeIcon'
import {
  File,
  FileArchive,
  FileCode,
  FileImage,
  FileMusic,
  FileSpreadsheet,
  FileText,
  FileVideo
} from '@/components/icons/motion-line-icons'
import { cn } from '@/lib/class-names'

type FileMark = LucideIcon | 'pdf'

const MARKS: readonly (readonly [FileMark, string])[] = [
  ['pdf', 'pdf'],
  [FileArchive, 'zip tar gz tgz 7z rar bz2 xz'],
  [FileText, 'md mdx txt rtf doc docx pages odt log'],
  [FileCode, 'html json xml yaml yml'],
  [FileSpreadsheet, 'csv tsv xls xlsx numbers ods'],
  [FileMusic, 'mp3 wav m4a aac flac ogg'],
  [FileVideo, 'mp4 mov webm mkv avi'],
  [FileImage, 'png jpg jpeg gif webp bmp heic avif tiff svg'],
  [File, 'bin dmg exe pkg iso']
]
const MARK_BY_TYPE = new Map(
  MARKS.flatMap(([mark, types]) => types.split(' ').map((type) => [type, mark] as const))
)

/** The line set has no PDF glyph, so this draws one on its sheet at its stroke. */
function PdfMark({
  strokeWidth,
  className,
  ...props
}: React.ComponentProps<LucideIcon>): React.JSX.Element {
  return (
    <span className={cn('relative inline-flex', className)} {...{ 'aria-hidden': true }}>
      <File {...props} strokeWidth={strokeWidth} className="size-full" />
      <svg
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth={1.35}
        strokeLinecap="round"
        strokeLinejoin="round"
        className="absolute inset-0 size-full"
      >
        <path d="M8.4 17.6c2.2-1.2 3.7-4.3 3.7-6.2 0-1.3-1.5-1.2-1.4.2.2 2.5 2 4 4.6 4.1 1.2 0 1-1.3-.3-1.3-2.3 0-5.2 1.2-6.6 2.3" />
      </svg>
    </span>
  )
}

// Every document mark wears the theme accent; its shape tells the types apart.
export function ChatAttachmentTypeIcon({ name, className }: { name: string; className?: string }) {
  const suffix = name.toLowerCase().split('.').at(-1)
  const type = suffix === 'markdown' ? 'md' : suffix === 'htm' ? 'html' : (suffix ?? '')
  const mark = MARK_BY_TYPE.get(type)
  if (!mark) {
    return <FileTypeIcon filePath={name} className={className} />
  }
  const props = {
    'aria-hidden': true,
    'data-file-type': type,
    strokeWidth: 1.6,
    className: cn(className, 'text-theme-accent-ink')
  } as const
  return mark === 'pdf' ? <PdfMark {...props} /> : createElement(mark, props)
}
