// @ts-nocheck
// ─────────────────────────────────────────────────────────────
// cleanup-expired-chat-images — Supabase Edge Function
//
// Deletes chat images older than RETENTION_DAYS (default: 14 days)
// from the 'chat-images' Storage bucket and marks those message rows
// as image_url = null, image_expired = true so Storage and cache
// size stay bounded over time.
//
// Auth:
//   Header: x-webhook-secret: <WEBHOOK_SECRET env var>
// ─────────────────────────────────────────────────────────────
import { createClient } from 'npm:@supabase/supabase-js@2';

const DEFAULT_RETENTION_DAYS = 14;
const DEFAULT_BATCH_LIMIT = 200;
const STORAGE_REMOVE_CHUNK = 100;

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers':
    'authorization, x-client-info, apikey, content-type, x-webhook-secret',
};

function jsonResponse(payload: unknown, status = 200): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  });
}

function extractStoragePath(publicUrl: string, bucketName: string): string | null {
  const marker = `/${bucketName}/`;
  const idx = publicUrl.indexOf(marker);
  if (idx === -1) return null;
  const raw = publicUrl.substring(idx + marker.length).split('?')[0];
  try {
    return decodeURIComponent(raw);
  } catch {
    return raw;
  }
}

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders });
  }

  if (req.method !== 'POST') {
    return jsonResponse({ error: 'Method not allowed. Use POST.' }, 405);
  }

  try {
    const supabaseUrl = Deno.env.get('SUPABASE_URL');
    const supabaseServiceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');

    if (!supabaseUrl || !supabaseServiceRoleKey) {
      return jsonResponse({ error: 'Missing Supabase credentials.' }, 500);
    }

    const webhookSecret = Deno.env.get('WEBHOOK_SECRET') ?? '';
    const incomingSecret = req.headers.get('x-webhook-secret') ?? '';
    if (!webhookSecret || incomingSecret !== webhookSecret) {
      return jsonResponse({ error: 'Unauthorized: invalid or missing x-webhook-secret.' }, 401);
    }

    let body: any = {};
    try {
      body = await req.json();
    } catch {
      body = {};
    }

    const retentionDays =
      typeof body?.retentionDays === 'number' && body.retentionDays > 0
        ? body.retentionDays
        : DEFAULT_RETENTION_DAYS;
    const batchLimit =
      typeof body?.batchLimit === 'number' && body.batchLimit > 0
        ? Math.min(body.batchLimit, 500)
        : DEFAULT_BATCH_LIMIT;

    const cutoffIso = new Date(Date.now() - retentionDays * 86_400_000).toISOString();

    const supabaseAdmin = createClient(supabaseUrl, supabaseServiceRoleKey, {
      auth: { persistSession: false },
    });

    const { data: expiredMessages, error: fetchError } = await supabaseAdmin
      .from('messages')
      .select('id, image_url')
      .eq('image_expired', false)
      .not('image_url', 'is', null)
      .lt('created_at', cutoffIso)
      .order('created_at', { ascending: true })
      .limit(batchLimit);

    if (fetchError) {
      return jsonResponse(
        { error: 'Failed to query expired chat images.', details: fetchError.message },
        500
      );
    }

    if (!expiredMessages || expiredMessages.length === 0) {
      return jsonResponse({
        success: true,
        expiredCount: 0,
        storageRemoved: 0,
        cutoffIso,
      });
    }

    const storagePaths: string[] = [];
    const messageIds: string[] = [];

    for (const row of expiredMessages) {
      messageIds.push(row.id);
      if (typeof row.image_url === 'string') {
        const path = extractStoragePath(row.image_url, 'chat-images');
        if (path) storagePaths.push(path);
      }
    }

    let storageRemoved = 0;
    for (let i = 0; i < storagePaths.length; i += STORAGE_REMOVE_CHUNK) {
      const chunk = storagePaths.slice(i, i + STORAGE_REMOVE_CHUNK);
      const { data: removedData, error: removeError } = await supabaseAdmin.storage
        .from('chat-images')
        .remove(chunk);
      if (removeError) {
        console.warn('[cleanup-expired-chat-images] Storage remove warning:', removeError.message);
      } else {
        storageRemoved += removedData?.length ?? chunk.length;
      }
    }

    const { error: updateError } = await supabaseAdmin
      .from('messages')
      .update({ image_url: null, image_expired: true })
      .in('id', messageIds);

    if (updateError) {
      return jsonResponse(
        { error: 'Failed to mark expired messages in database.', details: updateError.message },
        500
      );
    }

    return jsonResponse({
      success: true,
      expiredCount: messageIds.length,
      storageRemoved,
      cutoffIso,
    });
  } catch (err: any) {
    return jsonResponse(
      {
        error: 'Internal server error cleaning up expired chat images.',
        details: err instanceof Error ? err.message : String(err),
      },
      500
    );
  }
});
