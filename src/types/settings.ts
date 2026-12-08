export interface NotificationPreferenceFlags {
  chat_notifications: boolean;
  listing_notifications: boolean;
  request_notifications: boolean;
}

export type NotificationPreferenceKey = keyof NotificationPreferenceFlags;

export interface NotificationPreferences extends NotificationPreferenceFlags {
  user_id: string;
  updated_at?: string;
}

export type FeedbackType = 'Report a Problem' | 'Send Feedback';

export interface FeedbackSubmission {
  id?: string;
  user_id: string;
  type: FeedbackType;
  message: string;
  created_at?: string;
}
