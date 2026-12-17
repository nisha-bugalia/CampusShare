// @ts-nocheck
// ─────────────────────────────────────────────────────────────
// cleanup-expired-posts — Supabase Edge Function
//
// Deletes listings (plus their 'listing-images' Storage objects)
// and requests older than RETENTION_DAYS (default: 180 days / 6 months)
// so database size and Storage stay bounded over years.
//
// Auth:
//   Header: x-webhook-secret: <WEBHOOK_SECRET env var>
// ─────────────────────────────────────────────────────────────
import { createClient } from 'npm:@supabase/supabase-js@2';

const DEFAULT_RETENTION_DAYS = 180;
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

    const cutoffIso =
      typeof body?.beforeIso === 'string' && body.beforeIso.trim()
        ? body.beforeIso.trim()
        : new Date(Date.now() - retentionDays * 86_400_000).toISOString();

    const supabaseAdmin = createClient(supabaseUrl, supabaseServiceRoleKey, {
      auth: { persistSession: false },
    });

    // 1. Find expired listings and remove their Storage objects first
    const { data: oldListings, error: listingsFetchErr } = await supabaseAdmin
      .from('listings')
      .select('id, image_url')
      .lt('created_at', cutoffIso)
      .order('created_at', { ascending: true })
      .limit(batchLimit);

    if (listingsFetchErr) {
      return jsonResponse(
        { error: 'Failed to query expired listings.', details: listingsFetchErr.message },
        500
      );
    }

    let storageRemoved = 0;
    let listingsDeleted = 0;

    if (oldListings && oldListings.length > 0) {
      const paths: string[] = [];
      const listingIds: string[] = [];

      for (const row of oldListings) {
        listingIds.push(row.id);
        if (typeof row.image_url === 'string') {
          const path = extractStoragePath(row.image_url, 'listing-images');
          if (path) paths.push(path);
        }
      }

      for (let i = 0; i < paths.length; i += STORAGE_REMOVE_CHUNK) {
        const chunk = paths.slice(i, i + STORAGE_REMOVE_CHUNK);
        const { data: removed, error: removeErr } = await supabaseAdmin.storage
          .from('listing-images')
          .remove(chunk);
        if (removeErr) {
          console.warn('[cleanup-expired-posts] Storage remove warning:', removeErr.message);
        } else {
          storageRemoved += removed?.length ?? chunk.length;
        }
      }

      const { error: deleteListingsErr } = await supabaseAdmin
        .from('listings')
        .delete()
        .in('id', listingIds);

      if (deleteListingsErr) {
        return jsonResponse(
          { error: 'Failed to delete expired listings.', details: deleteListingsErr.message },
          500
        );
      }

      listingsDeleted = listingIds.length;
    }

    // 2. Find and delete expired requests
    const { data: oldRequests, error: requestsFetchErr } = await supabaseAdmin
      .from('requests')
      .select('id')
      .lt('created_at', cutoffIso)
      .order('created_at', { ascending: true })
      .limit(batchLimit);

    if (requestsFetchErr) {
      return jsonResponse(
        { error: 'Failed to query expired requests.', details: requestsFetchErr.message },
        500
      );
    }

    let requestsDeleted = 0;
    if (oldRequests && oldRequests.length > 0) {
      const requestIds = oldRequests.map((r: any) => r.id);
      const { error: deleteRequestsErr } = await supabaseAdmin
        .from('requests')
        .delete()
        .in('id', requestIds);

      if (deleteRequestsErr) {
        return jsonResponse(
          { error: 'Failed to delete expired requests.', details: deleteRequestsErr.message },
          500
        );
      }
      requestsDeleted = requestIds.length;
    }

    return jsonResponse({
      success: true,
      cutoffIso,
      listingsDeleted,
      requestsDeleted,
      storageRemoved,
    });
  } catch (err: any) {
    return jsonResponse(
      {
        error: 'Internal server error cleaning up expired posts.',
        details: err instanceof Error ? err.message : String(err),
      },
      500
    );
  }
});
