import zlib from 'node:zlib';
import { readFileSync } from 'node:fs';
import sharp from 'sharp';
import { renderSizes, sniffImage } from './image.js';

const fixture = (name: string) =>
  readFileSync(new URL(`../../test/fixtures/${name}`, import.meta.url));

describe('sniffImage', () => {
  it('knows jpeg, png and webp by their bytes', () => {
    expect(sniffImage(fixture('photo-exif.jpg'))).toBe('image/jpeg');
    expect(sniffImage(fixture('photo.png'))).toBe('image/png');
    expect(sniffImage(fixture('photo.webp'))).toBe('image/webp');
  });

  it('anything else is null', () => {
    expect(sniffImage(fixture('not-an-image.pdf'))).toBeNull();
    expect(sniffImage(Buffer.alloc(0))).toBeNull();
  });
});

describe('renderSizes', () => {
  it('WebP view (≤1600) and thumb (400), turned upright, without metadata', async () => {
    // Stored 2000×1200 with EXIF orientation 6: upright it is 1200×2000.
    const { view, thumb } = await renderSizes(fixture('photo-exif.jpg'));
    const v = await sharp(view).metadata();
    const t = await sharp(thumb).metadata();
    expect([v.format, t.format]).toEqual(['webp', 'webp']);
    expect([v.width, v.height]).toEqual([960, 1600]);
    expect([t.width, t.height]).toEqual([240, 400]);
    expect(v.exif).toBeUndefined();
    expect(t.exif).toBeUndefined();
    expect(v.orientation).toBeUndefined();
  });

  it('a truncated jpeg is refused', async () => {
    await expect(renderSizes(fixture('truncated.jpg'))).rejects.toThrow();
  });
});

describe('renderSizes limits', () => {
  /** A small PNG claiming 12000×12000 (144 MP), with only the start of its pixel data. */
  function hugePngHeader(): Buffer {
    const chunk = (type: string, data: Buffer) => {
      const len = Buffer.alloc(4);
      len.writeUInt32BE(data.length);
      const body = Buffer.concat([Buffer.from(type, 'latin1'), data]);
      const crc = Buffer.alloc(4);
      crc.writeUInt32BE(zlib.crc32(body));
      return Buffer.concat([len, body, crc]);
    };
    const ihdr = Buffer.alloc(13);
    ihdr.writeUInt32BE(12_000, 0);
    ihdr.writeUInt32BE(12_000, 4);
    ihdr.writeUInt8(8, 8); // bit depth
    ihdr.writeUInt8(2, 9); // RGB
    return Buffer.concat([
      Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
      chunk('IHDR', ihdr),
      chunk('IDAT', zlib.deflateSync(Buffer.alloc(1000))),
      chunk('IEND', Buffer.alloc(0)),
    ]);
  }

  it('refuses an image over the pixel limit before decoding it', async () => {
    await expect(renderSizes(hugePngHeader())).rejects.toThrow(/pixel limit/i);
  });
});
