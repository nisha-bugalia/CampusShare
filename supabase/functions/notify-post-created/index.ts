// @ts-nocheck
// ─────────────────────────────────────────────────────────────
// notify-post-created — Supabase Edge Function
//
// Invoked by Supabase Database Webhooks (INSERT on public.listings
// and INSERT on public.requests):
//   Header: x-webhook-secret: <WEBHOOK_SECRET env var>
//   Body:   { type: 'INSERT', table: 'listings' | 'requests', schema: 'public', record, old_record }
//
// Security & Optimization:
//   - Rejects callers without a valid x-webhook-secret header (401).
//   - Uses get_eligible_post_push_tokens() RPC to filter author,
//     per-type opt-outs, hostel visibility, and bidirectional blocks
//     in a single database query.
//   - Chunks Expo Push API payloads into batches of 100.
//   - Prunes dead DeviceNotRegistered tokens from public.push_tokens.
// ─────────────────────────────────────────────────────────────
import { createClient } from 'npm:@supabase/supabase-js@2';

const EXPO_BATCH_SIZE = 100;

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

function truncateText(value: string, maxLen: number): string {
  const clean = value.trim();
  if (clean.length <= maxLen) return clean;
  return clean.substring(0, maxLen - 3) + '...';
}

function buildPostNotificationContent(
  postKind: 'listing' | 'request',
  record: Record<string, any>,
  authorName: string,
  authorHostel: string | null
): { title: string; body: string; data: Record<string, string> } {
  const titleText = String(record.title ?? 'New Post').trim();
  const category = String(record.category ?? 'Campus').trim();
  const hostelLabel = String(record.hostel ?? authorHostel ?? '').trim();
  const authorLabel = hostelLabel ? `${authorName} (${hostelLabel})` : authorName;

  if (postKind === 'listing') {
    const listingType = String(record.listing_type ?? 'sell');
    const hasPrice = record.price !== null && record.price !== undefined && !isNaN(Number(record.price));
    const numericPrice = hasPrice ? Number(record.price) : null;
    const rentalUnit = record.rental_unit === 'hour' ? 'hr' : 'day';

    let prefix = 'New Item';
    if (listingType === 'rent') {
      prefix = numericPrice !== null ? `New For Rent (₹${numericPrice}/${rentalUnit})` : 'New For Rent';
    } else if (listingType === 'sell') {
      prefix = numericPrice !== null ? `New For Sale (₹${numericPrice})` : 'New For Sale';
    } else if (listingType === 'give') {
      prefix = 'Free Item Available';
    }

    return {
      title: truncateText(`${prefix}: ${titleText}`, 90),
      body: truncateText(`${authorLabel} • ${category}`, 120),
      data: {
        type: 'new_listing',
        listingId: String(record.id),
      },
    };
  }

  const hasBudget = record.budget !== null && record.budget !== undefined && !isNaN(Number(record.budget));
  const budgetSuffix = hasBudget ? ` • Budget ₹${Number(record.budget)}` : '';

  return {
    title: truncateText(`New Request: ${titleText}`, 90),
    body: truncateText(`${authorLabel} needs this • ${category}${budgetSuffix}`, 120),
    data: {
      type: 'new_request',
      requestId: String(record.id),
    },
  };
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
      console.error('[notify-post-created] Missing SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY.');
      return jsonResponse({ error: 'Server configuration error: missing Supabase credentials.' }, 500);
    }

    const webhookSecret = Deno.env.get('WEBHOOK_SECRET') ?? '';
    const incomingWebhookSecret = req.headers.get('x-webhook-secret') ?? '';

    if (!webhookSecret || incomingWebhookSecret !== webhookSecret) {
      return jsonResponse(
        { error: 'Unauthorized: invalid or missing x-webhook-secret header.' },
        401
      );
    }

    let body: any = {};
    try {
      body = await req.json();
    } catch {
      return jsonResponse({ error: 'Invalid JSON request body.' }, 400);
    }

    if (body?.type !== 'INSERT') {
      return jsonResponse({
        skipped: true,
        reason: `Webhook event ignored: expected type=INSERT, got type=${body?.type ?? '(missing)'}.`,
      });
    }

    if (body?.schema !== 'public') {
      return jsonResponse({
        skipped: true,
        reason: `Webhook event ignored: expected schema=public, got schema=${body?.schema ?? '(missing)'}.`,
      });
    }

    if (body?.table !== 'listings' && body?.table !== 'requests') {
      return jsonResponse({
        skipped: true,
        reason: `Webhook event ignored: expected table=listings|requests, got table=${body?.table ?? '(missing)'}.`,
      });
    }

    const record = body?.record;
    if (!record || typeof record !== 'object' || Array.isArray(record)) {
      return jsonResponse({ error: 'Malformed webhook payload: record is missing.' }, 400);
    }

    const postId: string | null = record.id ?? null;
    const authorId: string | null = record.user_id ?? null;
    const postKind: 'listing' | 'request' = body.table === 'listings' ? 'listing' : 'request';

    if (!postId || !authorId || !record.title) {
      return jsonResponse(
        { error: 'Malformed webhook payload: record is missing id, user_id, or title.' },
        400
      );
    }

    if (record.status && record.status !== 'active') {
      return jsonResponse({
        skipped: true,
        reason: `Skipping ${postKind} ${postId}: status is '${record.status}'.`,
      });
    }

    const visibilityHostels: string[] = Array.isArray(record.visibility_hostels)
      ? record.visibility_hostels
      : [];

    const supabaseAdmin = createClient(supabaseUrl, supabaseServiceRoleKey, {
      auth: { persistSession: false },
    });

    // 1. Single indexed RPC query for all eligible recipients
    const { data: tokenRows, error: rpcError } = await supabaseAdmin.rpc(
      'get_eligible_post_push_tokens',
      {
        p_author_id: authorId,
        p_post_kind: postKind,
        p_visibility_hostels: visibilityHostels,
      }
    );

    if (rpcError) {
      console.error('[notify-post-created] RPC error:', rpcError);
      return jsonResponse(
        { error: 'Failed to resolve recipient push tokens.', details: rpcError.message },
        500
      );
    }

    const uniqueTokens = Array.from(
      new Set(
        (tokenRows ?? [])
          .map((row: any) => row?.expo_push_token)
          .filter((token: unknown): token is string => typeof token === 'string' && token.length > 0)
      )
    );

    if (uniqueTokens.length === 0) {
      return jsonResponse({
        success: true,
        skipped: true,
        reason: 'No eligible recipient push tokens found.',
      });
    }

    // 2. Fetch author profile for display name
    const { data: authorProfile } = await supabaseAdmin
      .from('profiles')
      .select('name, hostel')
      .eq('id', authorId)
      .maybeSingle();

    const authorName = authorProfile?.name || 'Campus Student';
    const content = buildPostNotificationContent(
      postKind,
      record,
      authorName,
      authorProfile?.hostel ?? null
    );

    // 3. Build Expo messages and dispatch in batches of 100
    const expoMessages = uniqueTokens.map((token) => ({
      to: token,
      sound: 'default',
      channelId: 'default',
      priority: 'high',
      title: content.title,
      body: content.body,
      data: content.data,
    }));

    const expoHeaders: Record<string, string> = {
      'Content-Type': 'application/json',
      Accept: 'application/json',
      'Accept-Encoding': 'gzip, deflate',
    };

    const expoAccessToken = Deno.env.get('EXPO_ACCESS_TOKEN');
    if (expoAccessToken) {
      expoHeaders['Authorization'] = `Bearer ${expoAccessToken}`;
    }

    let ticketsAccepted = 0;
    let ticketsFailed = 0;
    const deadTokens: string[] = [];

    for (let i = 0; i < expoMessages.length; i += EXPO_BATCH_SIZE) {
      const batch = expoMessages.slice(i, i + EXPO_BATCH_SIZE);
      const expoResponse = await fetch('https://exp.host/--/api/v2/push/send', {
        method: 'POST',
        headers: expoHeaders,
        body: JSON.stringify(batch),
      });

      if (!expoResponse.ok) {
        const errorText = await expoResponse.text();
        console.error(
          `[notify-post-created] Expo API HTTP ${expoResponse.status} on batch ${i / EXPO_BATCH_SIZE}:`,
          errorText
        );
        ticketsFailed += batch.length;
        continue;
      }

      const expoResult = await expoResponse.json();
      const tickets: any[] = Array.isArray(expoResult.data)
        ? expoResult.data
        : expoResult.data
          ? [expoResult.data]
          : [];

      tickets.forEach((ticket: any, idx: number) => {
        if (ticket?.status === 'ok') {
          ticketsAccepted += 1;
        } else {
          ticketsFailed += 1;
          if (ticket?.details?.error === 'DeviceNotRegistered' && batch[idx]?.to) {
            deadTokens.push(batch[idx].to);
          }
        }
      });
    }

    // 4. Prune dead DeviceNotRegistered tokens so future broadcasts stay fast
    if (deadTokens.length > 0) {
      const { error: cleanupError } = await supabaseAdmin
        .from('push_tokens')
        .delete()
        .in('expo_push_token', deadTokens);
      if (cleanupError) {
        console.warn('[notify-post-created] Failed to prune dead tokens:', cleanupError.message);
      }
    }

    return jsonResponse({
      success: ticketsAccepted > 0,
      postKind,
      postId,
      tokensTargeted: uniqueTokens.length,
      ticketsAccepted,
      ticketsFailed,
      prunedTokens: deadTokens.length,
    });
  } catch (err: any) {
    console.error('[notify-post-created] Unexpected error:', err);
    return jsonResponse(
      {
        error: 'Internal server error processing post notification.',
        details: err instanceof Error ? err.message : String(err),
      },
      500
    );
  }
});
