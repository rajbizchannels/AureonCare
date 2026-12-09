import * as ImagePicker from 'expo-image-picker';
import { ImageManipulator, SaveFormat } from 'expo-image-manipulator';
import { fitWithin } from './foodDiary';

/**
 * A meal photo for the food diary, from the camera or the library.
 *
 * Shrunk on the phone before upload, as the web portal does
 * (PortalFoodDiaryPanel `shrinkPhoto`): the long side at most 1280 px,
 * re-encoded as JPEG at 0.85. Re-encoding also drops EXIF, including the
 * location the camera may have written, and keeps the upload well under the
 * server's 6 MB cap on a mobile connection.
 */

export interface MealPhoto {
  /** For the preview. */
  uri: string;
  /** JPEG bytes, base64, no data: prefix. */
  base64: string;
}

export class PhotoPermissionError extends Error {}

export async function pickMealPhoto(from: 'camera' | 'library'): Promise<MealPhoto | null> {
  const permission = from === 'camera'
    ? await ImagePicker.requestCameraPermissionsAsync()
    : await ImagePicker.requestMediaLibraryPermissionsAsync();
  if (!permission.granted) {
    throw new PhotoPermissionError(
      from === 'camera' ? 'Camera access is needed to take a photo of your meal.' : 'Photo access is needed to choose a photo of your meal.'
    );
  }
  const options: ImagePicker.ImagePickerOptions = { mediaTypes: ['images'], quality: 1, exif: false };
  const result = from === 'camera' ? await ImagePicker.launchCameraAsync(options) : await ImagePicker.launchImageLibraryAsync(options);
  const asset = result.canceled ? null : result.assets[0];
  if (!asset) return null;

  const size = fitWithin(asset.width, asset.height);
  // Resize by the long side only, so the aspect ratio is kept exactly.
  const resize = asset.width >= asset.height ? { width: size.width } : { height: size.height };
  const rendered = await ImageManipulator.manipulate(asset.uri).resize(resize).renderAsync();
  const saved = await rendered.saveAsync({ format: SaveFormat.JPEG, compress: 0.85, base64: true });
  if (!saved.base64) throw new Error('Could not read that photo.');
  return { uri: saved.uri, base64: saved.base64 };
}
