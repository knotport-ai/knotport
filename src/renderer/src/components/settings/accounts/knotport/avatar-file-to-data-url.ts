export const ACCEPTED_AVATAR_MIME_TYPES = ['image/png', 'image/jpeg', 'image/webp'] as const
export const AVATAR_SOURCE_MAX_BYTES = 10 * 1024 * 1024
export const AVATAR_OUTPUT_SIZE = 256
export const AVATAR_UPLOAD_MAX_DATA_URL_BYTES = 256 * 1024

const MIN_AVATAR_SIZE = 64
const INITIAL_QUALITY = 0.9
const MIN_QUALITY = 0.58
const QUALITY_STEP = 0.08
const SIZE_SCALE = 0.82
const SUPPORTED_DATA_URL_PREFIX = /^data:image\/(?:webp|jpeg|png);base64,/i

export type AvatarFileErrorCode =
  | 'invalid_type'
  | 'file_too_large'
  | 'decode_failed'
  | 'encode_failed'

export class AvatarFileError extends Error {
  constructor(
    public readonly code: AvatarFileErrorCode,
    message: string
  ) {
    super(message)
    this.name = 'AvatarFileError'
  }
}

export function isAcceptedAvatarFile(file: Pick<File, 'type'>): boolean {
  const normalized = file.type.trim().toLowerCase()
  return (ACCEPTED_AVATAR_MIME_TYPES as readonly string[]).includes(normalized)
}

function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        resolve(reader.result)
        return
      }
      reject(new AvatarFileError('decode_failed', 'Could not read that file.'))
    }
    reader.onerror = () => reject(new AvatarFileError('decode_failed', 'Could not read that file.'))
    reader.readAsDataURL(file)
  })
}

function loadImageFromDataUrl(dataUrl: string): Promise<HTMLImageElement> {
  return new Promise<HTMLImageElement>((resolve, reject) => {
    const image = new Image()
    image.onload = () => resolve(image)
    image.onerror = () =>
      reject(new AvatarFileError('decode_failed', 'Could not decode that image.'))
    image.src = dataUrl
  })
}

function encodeCanvasAvatar(canvas: HTMLCanvasElement, quality: number): string {
  const webp = canvas.toDataURL('image/webp', quality)
  if (webp.toLowerCase().startsWith('data:image/webp;base64,')) {
    return webp
  }
  const jpeg = canvas.toDataURL('image/jpeg', quality)
  if (jpeg.toLowerCase().startsWith('data:image/jpeg;base64,')) {
    return jpeg
  }
  return canvas.toDataURL('image/png')
}

export async function fileToAvatarDataUrl(file: File): Promise<string> {
  if (!isAcceptedAvatarFile(file)) {
    throw new AvatarFileError('invalid_type', 'Choose a PNG, JPEG, or WebP image.')
  }
  if (file.size > AVATAR_SOURCE_MAX_BYTES) {
    throw new AvatarFileError('file_too_large', 'Choose an image smaller than 10 MB.')
  }

  const rawDataUrl = await readFileAsDataUrl(file)
  const image = await loadImageFromDataUrl(rawDataUrl)
  const canvas = document.createElement('canvas')
  const context = canvas.getContext('2d')
  if (!context) {
    throw new AvatarFileError('encode_failed', 'Could not prepare that image.')
  }

  const imageWidth = image.naturalWidth || image.width
  const imageHeight = image.naturalHeight || image.height
  if (!imageWidth || !imageHeight) {
    throw new AvatarFileError('decode_failed', 'Could not read image dimensions.')
  }

  const sourceSize = Math.min(imageWidth, imageHeight)
  const sourceX = (imageWidth - sourceSize) / 2
  const sourceY = (imageHeight - sourceSize) / 2

  let size = AVATAR_OUTPUT_SIZE
  let quality = INITIAL_QUALITY
  let best = ''

  while (size >= MIN_AVATAR_SIZE) {
    canvas.width = size
    canvas.height = size
    context.clearRect(0, 0, size, size)
    context.drawImage(image, sourceX, sourceY, sourceSize, sourceSize, 0, 0, size, size)

    const dataUrl = encodeCanvasAvatar(canvas, quality)
    best = dataUrl
    if (
      SUPPORTED_DATA_URL_PREFIX.test(dataUrl) &&
      dataUrl.length <= AVATAR_UPLOAD_MAX_DATA_URL_BYTES
    ) {
      return dataUrl
    }

    if (quality > MIN_QUALITY) {
      quality = Math.max(MIN_QUALITY, Number((quality - QUALITY_STEP).toFixed(2)))
    } else {
      size = Math.floor(size * SIZE_SCALE)
      quality = INITIAL_QUALITY
    }
  }

  if (
    best &&
    SUPPORTED_DATA_URL_PREFIX.test(best) &&
    best.length <= AVATAR_UPLOAD_MAX_DATA_URL_BYTES
  ) {
    return best
  }
  throw new AvatarFileError('encode_failed', 'Could not process that avatar. Try another image.')
}
