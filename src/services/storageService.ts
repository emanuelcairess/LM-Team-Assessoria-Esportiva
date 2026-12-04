import { ref, uploadString, getDownloadURL } from 'firebase/storage';
import { auth, storage } from '../lib/firebase';

export interface ImageUploadOptions {
  /** Logical storage folder, e.g. "athletes/ath_01/avatars" or "athletes/ath_01/assessments" */
  folderPath: string;
  /** Optional filename prefix (sanitized automatically) */
  filePrefix?: string;
}

const MAX_DATA_URL_BYTES = 5 * 1024 * 1024; // 5 MB limit matching storage.rules

function sanitizeSegment(input: string): string {
  return input.replace(/[^a-zA-Z0-9_\-.]/g, '_').slice(0, 64) || 'img';
}

/**
 * Uploads a compressed Data URL image to Firebase Cloud Storage and returns its download URL.
 * Prevents hitting Firestore's 1 MiB document size limit with inline base64 images.
 *
 * Falls back gracefully to returning the original dataUrl only if Firebase Storage is not
 * configured or the user is offline/unauthenticated in local development.
 */
export async function uploadImageDataUrl(
  dataUrl: string,
  options: ImageUploadOptions
): Promise<{ url: string; uploadedToStorage: boolean }> {
  if (!dataUrl || !dataUrl.startsWith('data:image/')) {
    return { url: dataUrl, uploadedToStorage: false };
  }

  // Approximate decoded byte length
  const base64Part = dataUrl.split(',')[1] || '';
  const approxBytes = Math.ceil((base64Part.length * 3) / 4);
  if (approxBytes > MAX_DATA_URL_BYTES) {
    throw new Error('A imagem excede o limite máximo permitido de 5 MB.');
  }

  if (!storage || !auth?.currentUser) {
    return { url: dataUrl, uploadedToStorage: false };
  }

  const mimeMatch = dataUrl.match(/^data:(image\/[a-zA-Z0-9.+-]+);base64,/);
  const contentType = mimeMatch?.[1] || 'image/jpeg';
  const ext = contentType.includes('webp')
    ? 'webp'
    : contentType.includes('png')
    ? 'png'
    : 'jpg';

  const cleanFolder = options.folderPath
    .split('/')
    .filter(Boolean)
    .map(sanitizeSegment)
    .join('/');
  const prefix = sanitizeSegment(options.filePrefix || 'photo');
  const objectPath = `${cleanFolder}/${prefix}_${Date.now()}.${ext}`;

  try {
    const storageRef = ref(storage, objectPath);
    await uploadString(storageRef, dataUrl, 'data_url', {
      contentType,
      cacheControl: 'public, max-age=31536000'
    });
    const downloadUrl = await getDownloadURL(storageRef);
    return { url: downloadUrl, uploadedToStorage: true };
  } catch (err) {
    console.warn('[Storage] Upload to Cloud Storage failed, falling back to inline preview:', err);
    return { url: dataUrl, uploadedToStorage: false };
  }
}
