/** Larger than the 1600 px view the server makes, small enough to send from a phone. */
export const MAX_EDGE_PX = 2560;
/** Vercel refuses request bodies over 4.5 MB, so a photo stays under this. */
export const MAX_PHOTO_BYTES = 4 * 1024 * 1024;
const JPEG_QUALITY = 0.85;

/** The size that fits a `max` square, keeping the proportions and never enlarging. */
export function fitWithin(
  w: number,
  h: number,
  max: number,
): { width: number; height: number } {
  const scale = Math.min(1, max / Math.max(w, h));
  return {
    width: Math.max(1, Math.round(w * scale)),
    height: Math.max(1, Math.round(h * scale)),
  };
}

/**
 * Upright, at most 2560 px, JPEG 0.85, without the photo's metadata (a phone writes the place
 * into it). A file the browser cannot decode comes back unchanged: the API says what is wrong.
 */
export async function shrinkPhoto(file: File): Promise<Blob> {
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(file, { imageOrientation: "from-image" });
  } catch {
    return file;
  }
  const canvas = document.createElement("canvas");
  try {
    const { width, height } = fitWithin(
      bitmap.width,
      bitmap.height,
      MAX_EDGE_PX,
    );
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d");
    if (!ctx) return file;
    // JPEG has no transparency: without this, clear parts of a PNG turn black.
    ctx.fillStyle = "#fff";
    ctx.fillRect(0, 0, width, height);
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(bitmap, 0, 0, width, height);
    const blob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob(resolve, "image/jpeg", JPEG_QUALITY),
    );
    return blob ?? file;
  } finally {
    // Phones run out of memory over several photos when these wait for the garbage collector.
    bitmap.close();
    canvas.width = 0;
    canvas.height = 0;
  }
}
