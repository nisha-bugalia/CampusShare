import { ImageManipulator, SaveFormat } from 'expo-image-manipulator';
import { decode } from 'base64-arraybuffer';
import { supabase } from '../lib/supabase';

const DEFAULT_MAX_WIDTH = 720;
const DEFAULT_JPEG_QUALITY = 0.6;
const CHAT_MAX_WIDTH = 640;
const CHAT_JPEG_QUALITY = 0.55;
/** 1 year cache — safe because every uploaded listing file gets a unique filename. */
const STORAGE_CACHE_CONTROL_SECONDS = '31536000';
/** 14 days cache & retention window for chat images to bound storage & cache growth. */
export const CHAT_IMAGE_RETENTION_DAYS = 14;
const CHAT_IMAGE_RETENTION_MS = CHAT_IMAGE_RETENTION_DAYS * 86_400_000;
const CHAT_CACHE_CONTROL_SECONDS = String(CHAT_IMAGE_RETENTION_DAYS * 86_400);

export function isChatImageExpired(
  createdAt?: string | null,
  imageUrl?: string | null,
  imageExpired?: boolean | null
): boolean {
  if (imageExpired) return true;
  if (!imageUrl || !createdAt) return false;
  const ts = new Date(createdAt).getTime();
  if (isNaN(ts)) return false;
  return Date.now() - ts >= CHAT_IMAGE_RETENTION_MS;
}

export interface SelectedListingImage {
  uri: string;
  width?: number;
  base64?: string | null;
  mimeType?: string;
}

export interface UploadedListingImage {
  filePath: string;
  publicUrl: string;
}

interface UploadOptions {
  bucket: 'listing-images' | 'chat-images';
  maxWidth: number;
  quality: number;
  cacheControlSeconds: string;
  fileNamePrefix?: string;
}

async function uploadCompressedImage(
  userId: string,
  selectedImage: SelectedListingImage,
  options: UploadOptions
): Promise<UploadedListingImage> {
  const context = ImageManipulator.manipulate(selectedImage.uri);

  if (!selectedImage.width || selectedImage.width > options.maxWidth) {
    context.resize({ width: options.maxWidth });
  }

  const rendered = await context.renderAsync();
  const manipulated = await rendered.saveAsync({
    compress: options.quality,
    format: SaveFormat.JPEG,
    base64: true,
  });

  const prefix = options.fileNamePrefix ? `${options.fileNamePrefix}_` : '';
  const uniqueSuffix = `${Date.now()}_${Math.random().toString(36).substring(2, 10)}`;
  const fileName = `${prefix}${uniqueSuffix}.jpg`;
  const filePath = `${userId}/${fileName}`;

  let fileBody: ArrayBuffer;
  if (manipulated.base64) {
    fileBody = decode(manipulated.base64);
  } else {
    const response = await fetch(manipulated.uri);
    fileBody = await response.arrayBuffer();
  }

  // Check if server routes uploads to an external object store (e.g. Cloudflare R2)
  try {
    const { data: targetData } = await supabase.functions.invoke('get-upload-target', {
      body: {
        bucket: options.bucket,
        contentType: 'image/jpeg',
        filePath,
      },
    });

    if (
      targetData?.mode === 'presigned-put' &&
      typeof targetData.uploadUrl === 'string' &&
      typeof targetData.publicUrl === 'string'
    ) {
      const putResp = await fetch(targetData.uploadUrl, {
        method: 'PUT',
        headers: {
          'Content-Type': 'image/jpeg',
          'Cache-Control': `public, max-age=${options.cacheControlSeconds}`,
        },
        body: fileBody,
      });

      if (!putResp.ok) {
        throw new Error(`External upload failed with HTTP ${putResp.status}`);
      }

      return {
        filePath: typeof targetData.filePath === 'string' ? targetData.filePath : filePath,
        publicUrl: targetData.publicUrl,
      };
    }
  } catch (hookErr) {
    // Expected when get-upload-target is not deployed (Option 2: Supabase Storage).
    // Only rethrow if the external PUT itself failed after getting a presigned URL.
    if (hookErr instanceof Error && hookErr.message.startsWith('External upload failed')) {
      throw hookErr;
    }
  }

  const { error: uploadError } = await supabase.storage
    .from(options.bucket)
    .upload(filePath, fileBody, {
      contentType: 'image/jpeg',
      cacheControl: options.cacheControlSeconds,
      upsert: false,
    });

  if (uploadError) {
    throw new Error(uploadError.message);
  }

  const { data: urlData } = supabase.storage
    .from(options.bucket)
    .getPublicUrl(filePath);

  return {
    filePath,
    publicUrl: urlData.publicUrl,
  };
}

/**
 * Deletes an uploaded image from Supabase Storage or delegates to `delete-r2-object`
 * if the URL is hosted on an external object store (e.g. Cloudflare R2).
 */
export async function deleteUploadedImage(
  bucket: 'listing-images' | 'chat-images',
  imageUrl?: string | null
): Promise<void> {
  if (!imageUrl) return;
  try {
    const marker = `/${bucket}/`;
    const idx = imageUrl.indexOf(marker);
    if (idx !== -1) {
      const path = decodeURIComponent(imageUrl.substring(idx + marker.length).split('?')[0]);
      await supabase.storage.from(bucket).remove([path]);
    } else {
      await supabase.functions.invoke('delete-r2-object', {
        body: { bucket, imageUrl },
      });
    }
  } catch (err) {
    console.warn('[imageUpload] Non-critical image cleanup error:', err);
  }
}

/**
 * Resizes (max width 900px) and JPEG-compresses a picked image before uploading
 * it to the `listing-images` bucket with a 1-year Cache-Control header.
 */
export async function uploadCompressedListingImage(
  userId: string,
  selectedImage: SelectedListingImage
): Promise<UploadedListingImage> {
  return uploadCompressedImage(userId, selectedImage, {
    bucket: 'listing-images',
    maxWidth: DEFAULT_MAX_WIDTH,
    quality: DEFAULT_JPEG_QUALITY,
    cacheControlSeconds: STORAGE_CACHE_CONTROL_SECONDS,
  });
}

/**
 * Resizes (max width 800px) and JPEG-compresses (0.65) a chat image before
 * uploading it to the `chat-images` bucket with a 14-day Cache-Control header
 * matching the 14-day chat image retention window.
 */
export async function uploadCompressedChatImage(
  userId: string,
  conversationId: string,
  selectedImage: SelectedListingImage
): Promise<UploadedListingImage> {
  return uploadCompressedImage(userId, selectedImage, {
    bucket: 'chat-images',
    maxWidth: CHAT_MAX_WIDTH,
    quality: CHAT_JPEG_QUALITY,
    cacheControlSeconds: CHAT_CACHE_CONTROL_SECONDS,
    fileNamePrefix: conversationId,
  });
}
