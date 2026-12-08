import { Alert, Share } from 'react-native';
import type { ItemMode, Listing, RequestItem } from '../types/listing';

export const CAMPUS_SHARE_PLAY_STORE_URL =
  'https://play.google.com/store/apps/details?id=com.nitcampus.app';

const MODE_LABELS: Record<ItemMode, string> = {
  RENT: 'For Rent',
  SELL: 'For Sale',
  FREE: 'Free Give Away',
};

function truncateText(text: string, maxLength: number): string {
  const normalized = text.trim().replace(/\s+/g, ' ');
  if (normalized.length <= maxLength) return normalized;
  return `${normalized.slice(0, maxLength - 1).trimEnd()}…`;
}

/**
 * Formats a clear, standalone WhatsApp/group-chat preview message for a listing
 * so peers without CampusShare installed still know what is being offered.
 */
export function buildListingShareMessage(item: Listing): string {
  const modeLabel = MODE_LABELS[item.mode] ?? 'Available';
  const statusTag =
    item.status && item.status !== 'active' ? ` [${item.status.toUpperCase()}]` : '';
  const priceLabel =
    item.mode === 'FREE' ? 'Free (Give Away)' : item.price;

  const lines: string[] = [
    `*${modeLabel} on CampusShare (NIT Kurukshetra)*${statusTag}`,
    `${item.icon} *${item.title}*`,
    `💰 ${item.mode === 'RENT' ? 'Rent' : 'Price'}: ${priceLabel}`,
    `📍 Location: ${item.hostel}`,
    `🏷️ Category: ${item.category}`,
  ];

  if (item.ownerName && item.ownerName !== 'Campus User') {
    const ownerMeta = item.ownerBranch
      ? `${item.ownerName} (${item.ownerBranch.replace(/, NIT Kurukshetra$/, '')})`
      : item.ownerName;
    lines.push(`👤 Posted by: ${ownerMeta}`);
  }

  if (item.description?.trim()) {
    lines.push('', `"${truncateText(item.description, 180)}"`);
  }

  lines.push(
    '',
    'Message the student & view details on CampusShare:',
    CAMPUS_SHARE_PLAY_STORE_URL
  );

  return lines.join('\n');
}

/**
 * Formats a clear, standalone WhatsApp/group-chat preview message for a request
 * so peers without CampusShare installed immediately understand what is needed.
 */
export function buildRequestShareMessage(item: RequestItem): string {
  const headerLabel =
    item.urgency === 'Urgent'
      ? '*Urgent Item Request on CampusShare (NIT Kurukshetra)*'
      : '*Item Request on CampusShare (NIT Kurukshetra)*';
  const statusTag =
    item.status && item.status !== 'active' ? ` [${item.status.toUpperCase()}]` : '';

  const lines: string[] = [
    `${headerLabel}${statusTag}`,
    `${item.icon} *Looking for: ${item.title}*`,
    `💰 Budget: ${item.budget}`,
    `📍 Location: ${item.hostel}`,
    `🏷️ Category: ${item.category}`,
  ];

  if (item.requesterName && item.requesterName !== 'Campus User') {
    const requesterMeta = item.requesterBranch
      ? `${item.requesterName} (${item.requesterBranch.replace(/, NIT Kurukshetra$/, '')})`
      : item.requesterName;
    lines.push(`👤 Requested by: ${requesterMeta}`);
  }

  if (item.description?.trim()) {
    lines.push('', `"${truncateText(item.description, 180)}"`);
  }

  lines.push(
    '',
    'Have this item? Reply on CampusShare:',
    CAMPUS_SHARE_PLAY_STORE_URL
  );

  return lines.join('\n');
}

async function openNativeShareSheet(title: string, message: string): Promise<void> {
  try {
    await Share.share(
      {
        title,
        message,
      },
      {
        dialogTitle: title,
      }
    );
  } catch (err) {
    console.warn('[sharePost] Failed to open share sheet:', err);
    Alert.alert('Share Failed', 'Could not open the share sheet. Please try again.');
  }
}

export async function shareListing(item: Listing): Promise<void> {
  await openNativeShareSheet(
    `${item.title} — CampusShare`,
    buildListingShareMessage(item)
  );
}

export async function shareRequest(item: RequestItem): Promise<void> {
  await openNativeShareSheet(
    `Looking for: ${item.title} — CampusShare`,
    buildRequestShareMessage(item)
  );
}
