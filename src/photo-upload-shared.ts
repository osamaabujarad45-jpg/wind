import { api } from './api';
import { ApiError, apiSessionRevision, apiSessionSigningOut, JpegUpload } from './api-client';

export type PhotoSource = 'library' | 'camera';
export type PreparedPhoto = { blob: Blob; width: number; height: number; revision: number };
export const photoLimit = 700 * 1024;

export function photoSize(width: number, height: number) {
  const scale = Math.min(1, 1280 / Math.max(width, height));
  const size = { width: Math.round(width * scale), height: Math.round(height * scale) };
  if (!(size.width >= 64 && size.height >= 64)) throw new ApiError('image_dimensions');
  return size;
}

export async function uploadPhoto(photo: PreparedPhoto, onProgress?: (fraction: number) => void, signal?: AbortSignal) {
  if (photo.revision !== apiSessionRevision() || apiSessionSigningOut()) throw new ApiError('session_changed', 401);
  const data = await api<{ photo: string; url: string }>('/merchant/photos', new JpegUpload(photo.blob, onProgress), 'POST', signal);
  if (!/^[0-9a-f]{64}\.jpg$/.test(data?.photo) || data.url !== `/media/${data.photo}`) throw new ApiError('invalid_response', 502);
  onProgress?.(1);
  return data;
}
