import { supabase } from '../lib/supabase';
import type { FeedbackType, NotificationPreferenceFlags } from '../types/settings';

const DEFAULT_NOTIFICATION_PREFERENCES: NotificationPreferenceFlags = {
  chat_notifications: true,
  listing_notifications: true,
  request_notifications: true,
};

/**
 * Retrieves the user's notification preferences from Supabase.
 * Each preference defaults to true if no row or column value exists yet.
 */
export async function getNotificationPreferences(
  userId: string
): Promise<{ preferences: NotificationPreferenceFlags; error: Error | null }> {
  try {
    const { data, error } = await supabase
      .from('notification_preferences')
      .select('chat_notifications, listing_notifications, request_notifications')
      .eq('user_id', userId)
      .maybeSingle();

    if (error) {
      console.warn('[settingsService] Error fetching notification preferences:', error.message);
      return {
        preferences: { ...DEFAULT_NOTIFICATION_PREFERENCES },
        error: new Error(error.message),
      };
    }

    if (!data) {
      return {
        preferences: { ...DEFAULT_NOTIFICATION_PREFERENCES },
        error: null,
      };
    }

    return {
      preferences: {
        chat_notifications: data.chat_notifications !== false,
        listing_notifications: data.listing_notifications !== false,
        request_notifications: data.request_notifications !== false,
      },
      error: null,
    };
  } catch (err: any) {
    const msg = err instanceof Error ? err.message : String(err);
    console.warn('[settingsService] Unexpected error in getNotificationPreferences:', msg);
    return {
      preferences: { ...DEFAULT_NOTIFICATION_PREFERENCES },
      error: new Error(msg),
    };
  }
}

/**
 * Updates one or more notification preferences for the user in Supabase.
 * Accepts partial updates so toggling one channel never overwrites another.
 */
export async function updateNotificationPreferences(
  userId: string,
  updates: Partial<NotificationPreferenceFlags>
): Promise<{ error: Error | null }> {
  try {
    const { error } = await supabase
      .from('notification_preferences')
      .upsert(
        {
          user_id: userId,
          ...updates,
          updated_at: new Date().toISOString(),
        },
        { onConflict: 'user_id' }
      );

    if (error) {
      console.error('[settingsService] Error updating notification preferences:', error.message);
      return { error: new Error(error.message) };
    }

    return { error: null };
  } catch (err: any) {
    const msg = err instanceof Error ? err.message : String(err);
    console.error('[settingsService] Unexpected error in updateNotificationPreferences:', msg);
    return { error: new Error(msg) };
  }
}

/**
 * Submits user product feedback or bug reports into public.feedback.
 */
export async function submitFeedback(
  userId: string,
  type: FeedbackType,
  message: string
): Promise<{ error: Error | null }> {
  try {
    const cleanMessage = message.trim();
    if (cleanMessage.length < 5) {
      return { error: new Error('Please provide at least 5 characters describing your feedback or problem.') };
    }

    const { error } = await supabase.from('feedback').insert({
      user_id: userId,
      type,
      message: cleanMessage,
    });

    if (error) {
      console.error('[settingsService] Error submitting feedback:', error.message);
      return { error: new Error(error.message) };
    }

    return { error: null };
  } catch (err: any) {
    const msg = err instanceof Error ? err.message : String(err);
    console.error('[settingsService] Unexpected error in submitFeedback:', msg);
    return { error: new Error(msg) };
  }
}
