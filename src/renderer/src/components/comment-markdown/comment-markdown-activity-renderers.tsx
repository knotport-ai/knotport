import type { Components } from 'react-markdown'
import { MarkdownGitHubCallout } from '@/components/comment-markdown/markdown-github-callout'
import { readGitHubCalloutKind } from '../../../../shared/github/markdown/github-callouts'
import {
  CommentMarkdownActivityCode,
  CommentMarkdownDocumentPre
} from './comment-markdown-code-renderers'
import { DocumentMarkdownImage } from './comment-markdown-document-image'
import {
  GitHubUserAttachmentVideo,
  isGitHubUserAttachmentVideoLink
} from './comment-markdown-github-attachment-media'
import {
  MARKDOWN_TABLE_CELL_COMPONENTS,
  MarkdownList,
  MarkdownListItem
} from './markdown-text-direction'
import { markdownNodeDirection } from '../../../../shared/markdown/markdown-text-direction'
import {
  handleMarkdownAnchorAuxClick,
  handleMarkdownAnchorClick,
  type CommentMarkdownLinkClickHandler,
  type DocumentCodeBlockRenderer
} from './comment-markdown-anchor-handlers'

function activityHeading(
  Tag: 'h1' | 'h2' | 'h3' | 'h4' | 'h5' | 'h6',
  className: string
): Components['h1'] {
  return ({ node, children }) => (
    <Tag dir={markdownNodeDirection(node)} className={className}>
      {children}
    </Tag>
  )
}

const ACTIVITY_HEADING_COMPONENTS: Pick<Components, 'h1' | 'h2' | 'h3' | 'h4' | 'h5' | 'h6'> = {
  h1: activityHeading('h1', 'mt-2 mb-1 text-[12.5px] font-semibold leading-[1.35] first:mt-0'),
  h2: activityHeading(
    'h2',
    'mt-[7px] mb-[3px] text-[12px] font-semibold leading-[1.35] first:mt-0'
  ),
  h3: activityHeading(
    'h3',
    'mt-[7px] mb-[3px] text-[12px] font-semibold leading-[1.35] first:mt-0'
  ),
  h4: activityHeading('h4', 'mt-1.5 mb-0.5 text-[12px] font-semibold leading-[1.35] first:mt-0'),
  h5: activityHeading('h5', 'mt-1.5 mb-0.5 text-[12px] font-semibold leading-[1.35] first:mt-0'),
  h6: activityHeading('h6', 'mt-1.5 mb-0.5 text-[12px] font-semibold leading-[1.35] first:mt-0')
}

/** Compact T3 Markdown components for expanded worker, mail, and activity detail cards. */
export function createActivityCommentMarkdownComponents(
  onLinkClick?: CommentMarkdownLinkClickHandler,
  renderCodeBlock?: DocumentCodeBlockRenderer,
  embedMedia = true
): Components {
  return {
    p: ({ node, children }) => (
      <p dir={markdownNodeDirection(node)} className="my-1.5 leading-normal first:mt-0 last:mb-0">
        {children}
      </p>
    ),
    a: ({ node, href, children }) =>
      embedMedia && isGitHubUserAttachmentVideoLink(href, children) ? (
        <GitHubUserAttachmentVideo href={href}>{children}</GitHubUserAttachmentVideo>
      ) : (
        <a
          dir={markdownNodeDirection(node)}
          href={href || undefined}
          target="_blank"
          rel="noreferrer"
          className="break-all text-primary underline underline-offset-2 hover:text-primary/80"
          onClick={(e) => handleMarkdownAnchorClick(e, href, onLinkClick)}
          onAuxClick={(e) => handleMarkdownAnchorAuxClick(e, href, onLinkClick)}
        >
          {children}
        </a>
      ),
    code: CommentMarkdownActivityCode,
    pre: ({ node, children }) => (
      <CommentMarkdownDocumentPre
        renderCodeBlock={renderCodeBlock}
        renderDefaultCarouselImage={(image) => (
          <DocumentMarkdownImage alt={image.alt} src={image.src} onLinkClick={onLinkClick} />
        )}
        compact
        node={node}
      >
        {children}
      </CommentMarkdownDocumentPre>
    ),
    ul: ({ node, children }) => (
      <MarkdownList
        tag="ul"
        node={node}
        className="my-1.5 ms-4 list-disc space-y-0.5 first:mt-0 last:mb-0"
      >
        {children}
      </MarkdownList>
    ),
    ol: ({ node, children, start }) => (
      <MarkdownList
        tag="ol"
        node={node}
        start={start}
        className="my-1.5 ms-4 list-decimal space-y-0.5 first:mt-0 last:mb-0"
      >
        {children}
      </MarkdownList>
    ),
    li: ({ node, children }) => (
      <MarkdownListItem node={node} className="leading-normal [&>input]:pointer-events-none">
        {children}
      </MarkdownListItem>
    ),
    ...ACTIVITY_HEADING_COMPONENTS,
    hr: () => <hr className="my-2 border-border/60" />,
    blockquote: ({ node, children }) => {
      const calloutKind = readGitHubCalloutKind(node?.properties.dataCallout)
      const dir = markdownNodeDirection(node)
      return calloutKind ? (
        <MarkdownGitHubCallout
          dir={dir}
          kind={calloutKind}
          className="my-1.5 border-s-2 ps-2.5 first:mt-0 last:mb-0"
        >
          {children}
        </MarkdownGitHubCallout>
      ) : (
        <blockquote
          dir={dir}
          className="my-1.5 border-s-2 border-border/70 ps-2.5 text-muted-foreground first:mt-0 last:mb-0"
        >
          {children}
        </blockquote>
      )
    },
    img: ({ alt, src }) => <DocumentMarkdownImage alt={alt} src={src} onLinkClick={onLinkClick} />,
    table: ({ node, children }) => (
      <div className="my-1.5 max-w-full overflow-x-auto rounded-md bg-surface-raised shadow-surface-raised">
        <table
          dir={markdownNodeDirection(node)}
          className="min-w-full border-collapse text-[11px] [&_td]:border-t [&_td]:border-chat-divider [&_td]:px-1.5 [&_td]:py-1 [&_th]:bg-surface-inner [&_th]:px-1.5 [&_th]:py-1 [&_th]:text-start [&_th]:font-semibold"
        >
          {children}
        </table>
      </div>
    ),
    ...MARKDOWN_TABLE_CELL_COMPONENTS
  }
}

export const activityCommentMarkdownComponents: Components =
  createActivityCommentMarkdownComponents()
