import type { IoniconsIconName } from '@react-native-vector-icons/ionicons';

const CATEGORY_IONICON_MAP: Record<string, IoniconsIconName> = {
  All: 'pricetags-outline',
  Books: 'book-outline',
  Electronics: 'hardware-chip-outline',
  Clothing: 'shirt-outline',
  'Lab Equipment': 'flask-outline',
  Sports: 'football-outline',
  Other: 'cube-outline',
};

export function getCategoryIoniconName(category: string): IoniconsIconName {
  return CATEGORY_IONICON_MAP[category] ?? 'cube-outline';
}
