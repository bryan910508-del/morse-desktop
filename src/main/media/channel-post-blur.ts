import { nativeImage } from 'electron'
import { postPhotoBlurSide } from '../../shared/channel-post-photo'

// B561: the blurred picture a channel post carries for each photo, made as iOS makes it (ChannelMediaPreviewGenerator,
// ChannelMediaPreview.swift:131-156): the long side brought to 24px, JPEG at quality 0.5, in base64. Readers draw it at
// once while the picture is fetched. A picture that cannot be drawn simply travels without one ('').
export function channelPostBlur(bytes: Uint8Array): string {
  try {
    const image = nativeImage.createFromBuffer(Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength))
    const { width, height } = image.getSize()
    if (!width || !height) return ''
    const fit = width >= height ? { width: Math.min(width, postPhotoBlurSide) } : { height: Math.min(height, postPhotoBlurSide) }
    const jpeg = image.resize({ ...fit, quality: 'good' }).toJPEG(50)
    return jpeg.length ? jpeg.toString('base64') : ''
  } catch { return '' }
}
