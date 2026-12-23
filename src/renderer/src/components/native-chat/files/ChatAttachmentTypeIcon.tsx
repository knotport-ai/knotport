import { FileArchive, FileSpreadsheet, FileText, Globe } from 'lucide-react'
import { FileTypeIcon } from '@/components/icons/FileTypeIcon'
import { cn } from '@/lib/class-names'

// Every document mark wears the theme accent; its shape tells the types apart.
const DOCUMENT_ICONS = {
  pdf: FileText,
  zip: FileArchive,
  md: FileText,
  html: Globe,
  csv: FileSpreadsheet
}

export function ChatAttachmentTypeIcon({ name, className }: { name: string; className?: string }) {
  const suffix = name.toLowerCase().split('.').at(-1)
  const type = suffix === 'markdown' ? 'md' : suffix === 'htm' ? 'html' : suffix
  const Icon = Object.entries(DOCUMENT_ICONS).find(([extension]) => type === extension)?.[1]
  if (!Icon) {
    return <FileTypeIcon filePath={name} className={className} />
  }
  return (
    <Icon aria-hidden data-file-type={type} className={cn(className, 'text-theme-accent-ink')} />
  )
}
