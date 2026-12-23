import { ApiError, apiSessionRevision } from './api-client';
import { photoLimit, photoSize, type PhotoSource, type PreparedPhoto } from './photo-upload-shared';

export { uploadPhoto, type PhotoSource, type PreparedPhoto } from './photo-upload-shared';
export type PickedPhoto = { blob: Blob; width: number; height: number; revision: number };

export function photoSupported(source: PhotoSource = 'library') {
  return typeof document !== 'undefined' && typeof createImageBitmap === 'function'
    && (source === 'library' || 'capture' in document.createElement('input'));
}

const decode = (file: Blob) => createImageBitmap(file, { imageOrientation: 'from-image' });

export async function pickPhoto(source: PhotoSource): Promise<PickedPhoto | null> {
  if (!photoSupported(source)) return null;
  const revision = apiSessionRevision();
  const blob = await new Promise<File | null>(resolve => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = 'image/*';
    if (source === 'camera') input.capture = 'environment';
    input.onchange = () => resolve(input.files?.[0] ?? null);
    input.oncancel = () => resolve(null);
    input.click();
  });
  if (!blob) return null;
  const bitmap = await decode(blob);
  const { width, height } = bitmap;
  bitmap.close();
  return { blob, width, height, revision };
}

export async function preparePhoto(photo: PickedPhoto): Promise<PreparedPhoto> {
  const size = photoSize(photo.width, photo.height);
  const canvas = document.createElement('canvas');
  canvas.width = size.width;
  canvas.height = size.height;
  const context = canvas.getContext('2d');
  if (!context) throw new ApiError('invalid_image');
  const bitmap = await decode(photo.blob);
  try {
    context.fillStyle = 'white';
    context.fillRect(0, 0, size.width, size.height);
    context.drawImage(bitmap, 0, 0, size.width, size.height);
  } finally { bitmap.close(); }
  for (const quality of [0.8, 0.68, 0.52]) {
    const blob = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, 'image/jpeg', quality));
    if (blob && blob.size <= photoLimit) return { blob, ...size, revision: photo.revision };
  }
  throw new ApiError('too_large');
}
