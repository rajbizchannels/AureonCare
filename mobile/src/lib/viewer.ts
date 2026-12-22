import { Platform } from 'react-native';
import * as FileSystem from 'expo-file-system/legacy';
import * as IntentLauncher from 'expo-intent-launcher';
import * as Print from 'expo-print';
import * as Sharing from 'expo-sharing';
import { downloadError, mimeFor, safeFilename } from './documents';

/**
 * Download a document with the session's credential into the app's cache,
 * then show it in the phone's own viewer or hand it to the share sheet.
 *
 * - Android: View fires an ACTION_VIEW intent at a content:// URI, so the
 *   phone's default PDF (or image) viewer opens it; with no viewer installed
 *   it falls back to the share sheet.
 * - iOS: View opens a PDF in the print preview (pages, pinch to zoom, and
 *   Share from there); other types go to the share sheet, whose preview and
 *   "Open in…" cover them.
 * - Share is the system share sheet on both (Save to Files, Mail, AirDrop…).
 *
 * The files are health information, so they live in one cache folder that
 * is emptied on sign-out (`clearDocumentCache`) and never in the photo
 * library or Documents.
 */

export interface DownloadedFile {
  uri: string;
  mime: string;
  filename: string;
}

export interface FileSource {
  url: string;
  headers: Record<string, string>;
}

const folder = (): string => {
  const base = FileSystem.cacheDirectory;
  if (!base) throw new Error('Open this on your phone: this device cannot store the file.');
  return `${base}documents/`;
};

const headerOf = (headers: Record<string, string> | undefined, name: string): string | null => {
  if (!headers) return null;
  const hit = Object.keys(headers).find((k) => k.toLowerCase() === name);
  return hit ? headers[hit] ?? null : null;
};

/** Fetch the file into the cache. Throws a readable Error when the server refuses. */
export async function downloadDocument(source: FileSource, filename: string): Promise<DownloadedFile> {
  const dir = folder();
  await FileSystem.makeDirectoryAsync(dir, { intermediates: true }).catch(() => undefined);
  const name = safeFilename(filename);
  const target = `${dir}${Date.now().toString(36)}-${name}`;
  const result = await FileSystem.downloadAsync(source.url, target, { headers: source.headers }).catch(() => {
    throw new Error('You appear to be offline, or the server cannot be reached. Try again.');
  });
  if (result.status < 200 || result.status >= 300) {
    // The error body was written to the file: read it for the reason, then drop it.
    const body = await FileSystem.readAsStringAsync(result.uri).catch(() => null);
    await FileSystem.deleteAsync(result.uri, { idempotent: true }).catch(() => undefined);
    throw new Error(downloadError(result.status, body));
  }
  return { uri: result.uri, filename: name, mime: mimeFor(name, headerOf(result.headers, 'content-type')) };
}

const UTI_BY_MIME: Record<string, string> = {
  'application/pdf': 'com.adobe.pdf',
  'image/jpeg': 'public.jpeg',
  'image/png': 'public.png',
};

/**
 * Save a patient's own document to their phone. This is the patient's
 * right of access, so it is offered only to a signed-in patient, never to
 * staff (staff use Forward). Android asks for a folder once per save
 * (Downloads, Drive, ...); iOS opens the system sheet, where "Save to
 * Files" is the native way to keep a file.
 * Returns false if the patient cancelled.
 */
export async function saveDocumentToDevice(file: DownloadedFile): Promise<boolean> {
  if (Platform.OS === 'android') {
    const SAF = FileSystem.StorageAccessFramework;
    const perm = await SAF.requestDirectoryPermissionsAsync();
    if (!perm.granted) return false;
    const base = file.filename.replace(/\.[^.]+$/, '');
    const target = await SAF.createFileAsync(perm.directoryUri, base, file.mime);
    const data = await FileSystem.readAsStringAsync(file.uri, { encoding: FileSystem.EncodingType.Base64 });
    await FileSystem.writeAsStringAsync(target, data, { encoding: FileSystem.EncodingType.Base64 });
    return true;
  }
  await shareDocument(file, 'Save to Files');
  return true;
}

/** The system share sheet. Only used for a patient saving their own document. */
export async function shareDocument(file: DownloadedFile, title?: string): Promise<void> {
  if (!(await Sharing.isAvailableAsync())) throw new Error('Sharing is not available on this device.');
  await Sharing.shareAsync(file.uri, {
    mimeType: file.mime,
    UTI: UTI_BY_MIME[file.mime],
    dialogTitle: title ?? file.filename,
  });
}

/** FLAG_GRANT_READ_URI_PERMISSION: lets the viewer app read our content:// URI. */
const GRANT_READ = 1;

/** The phone's own viewer for the file. */
export async function viewDocument(file: DownloadedFile): Promise<void> {
  if (Platform.OS === 'android') {
    try {
      const contentUri = await FileSystem.getContentUriAsync(file.uri);
      await IntentLauncher.startActivityAsync('android.intent.action.VIEW', {
        data: contentUri,
        flags: GRANT_READ,
        type: file.mime,
      });
      return;
    } catch {
      // No app on the phone opens this type.
      throw new Error('No app on this phone can open this file type.');
    }
  }
  if (Platform.OS === 'ios' && file.mime === 'application/pdf') {
    // Closing the preview without printing rejects as "incomplete"; that is
    // how a person stops viewing, not a failure.
    await Print.printAsync({ uri: file.uri }).catch((e: unknown) => {
      if (!/incomplete|cancel/i.test(e instanceof Error ? e.message : String(e))) throw e;
    });
    return;
  }
  await shareDocument(file);
}

/** Delete every downloaded document. Called on sign-out. */
export async function clearDocumentCache(): Promise<void> {
  if (Platform.OS === 'web' || !FileSystem.cacheDirectory) return;
  await FileSystem.deleteAsync(`${FileSystem.cacheDirectory}documents/`, { idempotent: true }).catch(() => undefined);
}
