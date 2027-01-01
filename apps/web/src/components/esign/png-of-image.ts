import { ESIGN_FIELD_IMAGE } from '@firmivra/types';

/** What a person sees when their picture can't be used. */
export const IMAGE_PROBLEM = 'Choose a PNG or JPG image.';

const base64Of = async (blob: Blob) => {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let text = '';
  for (let i = 0; i < bytes.length; i += 0x8000)
    text += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(text);
};

/**
 * A chosen PNG or JPG as the PNG Firm Sign prints (base64): upright, its proportions kept, and
 * small enough for the API. The API checks the bytes again. Null when it is not a picture.
 */
export async function pngOfImage(file: File): Promise<string | null> {
  if (!['image/png', 'image/jpeg'].includes(file.type)) return null;
  const image = await createImageBitmap(file, { imageOrientation: 'from-image' }).catch(() => null);
  if (!image) return null;
  const { maxBytes, maxWidth, maxHeight } = ESIGN_FIELD_IMAGE;
  let scale = Math.min(1, maxWidth / image.width, maxHeight / image.height);
  try {
    // A photo takes many bytes as a PNG: it is drawn smaller until it fits.
    for (let tries = 0; tries < 12; tries += 1, scale *= 0.75) {
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.floor(image.width * scale));
      canvas.height = Math.max(1, Math.floor(image.height * scale));
      canvas.getContext('2d')?.drawImage(image, 0, 0, canvas.width, canvas.height);
      const blob = await new Promise<Blob | null>((done) => canvas.toBlob(done, 'image/png'));
      if (!blob) return null;
      if (blob.size <= maxBytes) return await base64Of(blob);
    }
    return null;
  } finally {
    image.close();
  }
}
