import { FileArchive, FileSpreadsheet, FileText, Globe } from 'lucide-react'
import { FileTypeIcon } from '@/components/icons/FileTypeIcon'
import { cn } from '@/lib/class-names'

const TINTED_FILE_TYPES = {
  pdf: { Icon: FileText, color: 'text-red-600 dark:text-red-400' },
  zip: { Icon: FileArchive, color: 'text-amber-700 dark:text-amber-400' },
  md: { Icon: FileText, color: 'text-slate-500 dark:text-slate-400' },
  html: { Icon: Globe, color: 'text-blue-600 dark:text-blue-400' },
  csv: { Icon: FileSpreadsheet, color: 'text-emerald-700 dark:text-emerald-400' }
}

export function ChatAttachmentTypeIcon({ name, className }: { name: string; className?: string }) {
  const suffix = name.toLowerCase().split('.').at(-1)
  const type = suffix === 'markdown' ? 'md' : suffix === 'htm' ? 'html' : suffix
  const kind = Object.entries(TINTED_FILE_TYPES).find(([extension]) => type === extension)?.[1]
  if (!kind) {
    return <FileTypeIcon filePath={name} className={className} />
  }
  return <kind.Icon aria-hidden data-file-type={type} className={cn(className, kind.color)} />
}
