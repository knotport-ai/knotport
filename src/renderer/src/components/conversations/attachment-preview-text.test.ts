import { afterEach, describe, expect, it } from 'vitest'
import { setRendererUiLanguage, translate } from '@/i18n/i18n'
import en from '@/i18n/locales/en.json'
import zhHant from '@/i18n/locales/zh-Hant.json'
import zh from '@/i18n/locales/zh.json'
import type { ChatAttachmentPreview } from '../../../../shared/conversations/chat-attachment-preview'
import { attachmentPreviewText, captionlessAttachmentText } from './attachment-preview-text'

const IMAGE: ChatAttachmentPreview = { kind: 'image' }
const VIDEO: ChatAttachmentPreview = { kind: 'video' }
const VOICE: ChatAttachmentPreview = { kind: 'voice' }
const FILE: ChatAttachmentPreview = { kind: 'file' }
const PDF: ChatAttachmentPreview = { kind: 'file', name: 'Quarterly-Report.pdf' }
const PLACE: ChatAttachmentPreview = { kind: 'location' }

const CASES: readonly ChatAttachmentPreview[][] = [
  [IMAGE],
  [IMAGE, IMAGE],
  [VIDEO],
  [VIDEO, VIDEO],
  [VOICE],
  [VOICE, VOICE],
  [PDF],
  [FILE],
  [PDF, FILE],
  [IMAGE, PDF],
  [PLACE],
  [{ kind: 'location', name: 'Cafe' }],
  []
]
const EN = [
  'Photo',
  '2 Photos',
  'Video',
  '2 Videos',
  'Voice message',
  '2 Voice messages',
  'Quarterly-Report.pdf',
  'File',
  '2 Files',
  '2 Attachments',
  'Location',
  'Cafe',
  ''
]
/** What the shipped catalog says for each case, so a missing or untranslated key fails. */
function catalogLabels({ conversations, voice }: typeof zh | typeof zhHant): string[] {
  const label = conversations.attachmentPreview
  const two = (text: string): string => text.replace('{{count}}', '2')
  return [
    label.photo,
    two(label.photoCount),
    label.video,
    two(label.videoCount),
    voice.bubble.voiceMessage,
    two(label.voiceCount),
    'Quarterly-Report.pdf',
    label.file,
    two(label.fileCount),
    two(label.attachmentCount),
    label.location,
    'Cafe',
    ''
  ]
}

describe('attachmentPreviewText', () => {
  afterEach(() => setRendererUiLanguage('en'))

  it.each([
    ['en', EN],
    ['zh', catalogLabels(zh)],
    ['zh-Hant', catalogLabels(zhHant)]
  ] as const)('labels every attachment mix in %s', async (language, expected) => {
    await setRendererUiLanguage(language)
    expect(CASES.map((attachments) => attachmentPreviewText(attachments, translate))).toEqual(
      expected
    )
  })

  it.each([
    ['zh', zh],
    ['zh-Hant', zhHant]
  ])('translates every label in %s', (_language, catalog) => {
    for (const [key, text] of Object.entries(en.conversations.attachmentPreview)) {
      expect(catalog.conversations.attachmentPreview).toHaveProperty(key)
      expect(Object.values(catalog.conversations.attachmentPreview)).not.toContain(text)
    }
  })

  it('yields to a caption', () => {
    const metadata = { attachments: [IMAGE] }
    expect(captionlessAttachmentText({ body: ' \n', metadata }, translate)).toBe('Photo')
    expect(captionlessAttachmentText({ body: 'Look', metadata }, translate)).toBe('')
    expect(captionlessAttachmentText({ body: '' }, translate)).toBe('')
  })
})
