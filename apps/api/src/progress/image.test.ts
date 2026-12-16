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
