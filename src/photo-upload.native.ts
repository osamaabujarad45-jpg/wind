import { requireOptionalNativeModule } from 'expo';
import { Platform } from 'react-native';
import { ApiError, apiSessionRevision } from './api-client';
import { photoLimit, photoSize, type PhotoSource, type PreparedPhoto } from './photo-upload-shared';

export { uploadPhoto, type PhotoSource, type PreparedPhoto } from './photo-upload-shared';
export type PickedPhoto = { uri: string; width: number; height: number; revision: number };

// Older installed binaries can receive this bundle before they contain the two modules.
// Android's Expo camera launcher requires CAMERA, intentionally absent from Wind.
export function photoSupported(source: PhotoSource = 'library') {
  return (source === 'library' || Platform.OS === 'ios')
    && !!requireOptionalNativeModule('ExponentImagePicker') && !!requireOptionalNativeModule('ExpoImageManipulator');
}

export async function pickPhoto(source: PhotoSource): Promise<PickedPhoto | null> {
  if (!photoSupported(source)) return null;
  const revision = apiSessionRevision();
  const picker = await import('expo-image-picker');
  if (source === 'camera' && !(await picker.requestCameraPermissionsAsync()).granted) return null;
  const launch = source === 'camera' ? picker.launchCameraAsync : picker.launchImageLibraryAsync;
  const result = await launch({ mediaTypes: ['images'], allowsEditing: false, quality: 1 });
  if (result.canceled) return null;
  const { uri, width, height } = result.assets[0];
  return { uri, width, height, revision };
}

export async function preparePhoto(photo: PickedPhoto): Promise<PreparedPhoto> {
  const { ImageManipulator, SaveFormat } = await import('expo-image-manipulator');
  const context = ImageManipulator.manipulate(photo.uri);
  try {
    // Use the decoded, oriented dimensions. A phone's file header may report the axes swapped.
    const original = await context.renderAsync();
    try {
      const { width, height } = photoSize(original.width, original.height);
      context.resize({ width, height });
    } finally { original.release(); }
    const image = await context.renderAsync();
    try {
      for (const compress of [0.8, 0.68, 0.52]) {
        const { uri, width, height } = await image.saveAsync({ format: SaveFormat.JPEG, compress });
        const blob = await (await fetch(uri)).blob();
        if (blob.size <= photoLimit) return { blob, width, height, revision: photo.revision };
      }
      throw new ApiError('too_large');
    } finally { image.release(); }
  } finally { context.release(); }
}
