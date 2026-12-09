import { ImageManipulator, SaveFormat } from 'expo-image-manipulator';
import { decode } from 'base64-arraybuffer';
import { supabase } from '../lib/supabase';

const DEFAULT_MAX_WIDTH = 900;
const DEFAULT_JPEG_QUALITY = 0.7;
const CHAT_MAX_WIDTH = 800;
const CHAT_JPEG_QUALITY = 0.65;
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
