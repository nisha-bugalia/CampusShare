/**
 * One-time migration script:
 * Downloads all existing listing & chat images from the OLD Supabase project,
 * compresses them with sharp (720px/60% JPEG for listings, 640px/55% JPEG for chat),
 * uploads them to the NEW Supabase project with proper Cache-Control headers,
 * and updates image_url in the NEW Supabase database.
 *
 * Usage (PowerShell):
 *   npm install --no-save sharp
 *   $env:OLD_SUPABASE_URL="https://<old-ref>.supabase.co"
 *   $env:OLD_SUPABASE_SERVICE_KEY="<old-service-role-key>"
 *   $env:NEW_SUPABASE_URL="https://<new-ref>.supabase.co"
 *   $env:NEW_SUPABASE_SERVICE_KEY="<new-service-role-key>"
 *   node scripts/migrate-compress-images.mjs
 */

import { createClient } from '@supabase/supabase-js';
import sharp from 'sharp';

const OLD_URL = process.env.OLD_SUPABASE_URL;
const OLD_KEY = process.env.OLD_SUPABASE_SERVICE_KEY;
const NEW_URL = process.env.NEW_SUPABASE_URL;
const NEW_KEY = process.env.NEW_SUPABASE_SERVICE_KEY;

if (!OLD_URL || !OLD_KEY || !NEW_URL || !NEW_KEY) {
  console.error(
    'Missing env vars. Set OLD_SUPABASE_URL, OLD_SUPABASE_SERVICE_KEY, NEW_SUPABASE_URL, NEW_SUPABASE_SERVICE_KEY.'
  );
  process.exit(1);
}

const oldAdmin = createClient(OLD_URL, OLD_KEY, { auth: { persistSession: false } });
const newAdmin = createClient(NEW_URL, NEW_KEY, { auth: { persistSession: false } });

function extractStoragePath(url, bucket) {
  const marker = `/${bucket}/`;
  const idx = url.indexOf(marker);
  if (idx === -1) return null;
  return decodeURIComponent(url.substring(idx + marker.length).split('?')[0]);
}

function toJpgPath(originalPath, fallbackPrefix) {
  const base = originalPath
    ? originalPath.replace(/\.[a-z0-9]+$/i, '')
    : `${fallbackPrefix}_${Date.now()}`;
  return `${base}.jpg`;
}

async function migrateTableImages({
  table,
  bucket,
  maxWidth,
  quality,
  cacheControl,
  filterExpired = false,
}) {
  let query = newAdmin.from(table).select('id, user_id, sender_id, image_url').not('image_url', 'is', null);
  if (table === 'listings') {
    query = newAdmin.from(table).select('id, user_id, image_url').not('image_url', 'is', null);
  } else {
    query = newAdmin
      .from(table)
      .select('id, sender_id, image_url')
      .not('image_url', 'is', null);
    if (filterExpired) {
      query = query.eq('image_expired', false);
    }
  }

  const { data: rows, error } = await query;
  if (error) {
    throw new Error(`Failed to fetch ${table}: ${error.message}`);
  }

  console.log(`\n[${table}] Found ${rows.length} rows with image_url`);

  let totalOldBytes = 0;
  let totalNewBytes = 0;
  let migrated = 0;
  let failed = 0;

  for (const row of rows) {
    const oldPath = extractStoragePath(row.image_url, bucket);
    if (!oldPath) {
      console.log(`  - Skipping ${row.id} (external/non-${bucket} URL)`);
      continue;
    }

    try {
      const { data: blob, error: dlErr } = await oldAdmin.storage.from(bucket).download(oldPath);
      if (dlErr || !blob) {
        throw new Error(dlErr?.message || 'Download failed');
      }

      const inputBuf = Buffer.from(await blob.arrayBuffer());
      totalOldBytes += inputBuf.length;

      const compressedBuf = await sharp(inputBuf)
        .rotate()
        .resize({ width: maxWidth, withoutEnlargement: true })
        .jpeg({ quality, mozjpeg: true })
        .toBuffer();

      totalNewBytes += compressedBuf.length;

      const ownerFolder = row.user_id || row.sender_id || 'migrated';
      const newPath = toJpgPath(oldPath, `${ownerFolder}/${row.id}`);

      const { error: upErr } = await newAdmin.storage.from(bucket).upload(newPath, compressedBuf, {
        contentType: 'image/jpeg',
        cacheControl,
        upsert: true,
      });

      if (upErr) {
        throw new Error(upErr.message);
      }

      const { data: urlData } = newAdmin.storage.from(bucket).getPublicUrl(newPath);

      const { error: updErr } = await newAdmin
        .from(table)
        .update({ image_url: urlData.publicUrl })
        .eq('id', row.id);

      if (updErr) {
        throw new Error(updErr.message);
      }

      migrated += 1;
      console.log(
        `  ✓ ${row.id}: ${(inputBuf.length / 1024).toFixed(1)} KB -> ${(compressedBuf.length / 1024).toFixed(1)} KB`
      );
    } catch (err) {
      failed += 1;
      console.warn(`  ✗ ${row.id} (${oldPath}): ${err.message}`);
    }
  }

  console.log(
    `[${table}] Done: migrated=${migrated}, failed=${failed}, total=${(totalOldBytes / 1024 / 1024).toFixed(2)} MB -> ${(totalNewBytes / 1024 / 1024).toFixed(2)} MB`
  );
}

await migrateTableImages({
  table: 'listings',
  bucket: 'listing-images',
  maxWidth: 720,
  quality: 60,
  cacheControl: '31536000',
});

await migrateTableImages({
  table: 'messages',
  bucket: 'chat-images',
  maxWidth: 640,
  quality: 55,
  cacheControl: '1209600',
  filterExpired: true,
});
