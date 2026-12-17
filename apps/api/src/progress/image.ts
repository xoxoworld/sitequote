import sharp from 'sharp';

// The production server has 512 MB: one thread per image, nothing kept between images.
sharp.concurrency(1);
sharp.cache(false);

export type PhotoType = 'image/jpeg' | 'image/png' | 'image/webp';

/** Long edges of the rendered sizes. */
export const VIEW_PX = 1600;
export const THUMB_PX = 400;
/**
 * Largest image decoded (25 MP): a small file that unpacks to a huge one is refused. Some JPEGs
 * are held in memory whole while decoding, about 3 bytes a pixel, and the server has 512 MB.
 * The web app sends at most 2560×2560.
 */
export const MAX_INPUT_PIXELS = 25_000_000;

/** The photo's type from its first bytes; the name and Content-Type are not trusted. */
export function sniffImage(bytes: Buffer): PhotoType | null {
  if (
    bytes.length >= 3 &&
    bytes[0] === 0xff &&
    bytes[1] === 0xd8 &&
    bytes[2] === 0xff
  ) {
    return 'image/jpeg';
  }
  if (
    bytes.length >= 8 &&
    bytes
      .subarray(0, 8)
      .equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))
  ) {
    return 'image/png';
  }
  if (
    bytes.length >= 12 &&
    bytes.toString('latin1', 0, 4) === 'RIFF' &&
    bytes.toString('latin1', 8, 12) === 'WEBP'
  ) {
    return 'image/webp';
  }
  return null;
}

/** Whether the header names more pixels than we decode. False when it cannot be read. */
export async function isTooManyPixels(bytes: Buffer): Promise<boolean> {
  try {
    const { width, height } = await sharp(bytes, {
      limitInputPixels: false,
    }).metadata();
    return width * height > MAX_INPUT_PIXELS;
  } catch {
    return false;
  }
}

/**
 * The sizes customers and staff see: turned upright, WebP, never enlarged, and without any
 * metadata (sharp keeps none unless asked, so the location in a phone photo is gone).
 * Rejects when the image cannot be decoded completely.
 */
export async function renderSizes(
  bytes: Buffer,
): Promise<{ view: Buffer; thumb: Buffer }> {
  const size = (px: number) =>
    sharp(bytes, { failOn: 'truncated', limitInputPixels: MAX_INPUT_PIXELS })
      .rotate()
      .resize(px, px, { fit: 'inside', withoutEnlargement: true })
      .webp({ quality: 80 })
      .toBuffer();
  const [view, thumb] = [await size(VIEW_PX), await size(THUMB_PX)];
  return { view, thumb };
}
