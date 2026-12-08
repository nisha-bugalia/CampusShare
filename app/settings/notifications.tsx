import React, { useState, useEffect } from 'react';
import {
  StyleSheet,
  Text,
  View,
  Switch,
  ActivityIndicator,
  ScrollView,
  Alert,
} from 'react-native';
import { Stack } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Ionicons, { type IoniconsIconName } from '@react-native-vector-icons/ionicons';
import { Colors } from '../../src/constants/colors';
import { Spacing, BorderRadius } from '../../src/constants/layout';
import { useAuth } from '../../src/context/AuthContext';
import {
  getNotificationPreferences,
  updateNotificationPreferences,
} from '../../src/services/settingsService';
import type {
  NotificationPreferenceFlags,
  NotificationPreferenceKey,
} from '../../src/types/settings';

interface NotificationOption {
  key: NotificationPreferenceKey;
  icon: IoniconsIconName;
  title: string;
  subtitle: string;
}

const NOTIFICATION_OPTIONS: NotificationOption[] = [
  {
    key: 'chat_notifications',
    icon: 'chatbubble-ellipses-outline',
    title: 'Messages',
    subtitle: 'Receive push alerts for new marketplace chat messages',
  },
  {
    key: 'listing_notifications',
    icon: 'bag-outline',
    title: 'New Listings',
    subtitle: 'Receive push alerts when someone posts an item (I HAVE)',
  },
  {
    key: 'request_notifications',
    icon: 'hand-left-outline',
    title: 'New Requests',
    subtitle: 'Receive push alerts when someone posts a request (I NEED)',
  },
];

export default function NotificationsSettingsScreen() {
  const insets = useSafeAreaInsets();
  const { user } = useAuth();

  const [preferences, setPreferences] = useState<NotificationPreferenceFlags>({
    chat_notifications: true,
    listing_notifications: true,
    request_notifications: true,
  });
  const [loading, setLoading] = useState(true);
  const [savingKeys, setSavingKeys] = useState<Record<NotificationPreferenceKey, boolean>>({
    chat_notifications: false,
    listing_notifications: false,
    request_notifications: false,
  });

  useEffect(() => {
    let isMounted = true;
    async function loadPreferences() {
      if (!user?.id) {
        setLoading(false);
        return;
      }
      try {
        const { preferences: loaded, error } = await getNotificationPreferences(user.id);
        if (isMounted) {
          if (error) {
            console.warn('[NotificationsSettings] Error loading preference:', error.message);
          }
          setPreferences(loaded);
        }
      } catch (err) {
        console.warn('[NotificationsSettings] Unexpected load error:', err);
      } finally {
        if (isMounted) {
          setLoading(false);
        }
      }
    }

    loadPreferences();
    return () => {
      isMounted = false;
    };
  }, [user?.id]);

  const handleToggle = async (key: NotificationPreferenceKey, newValue: boolean) => {
    if (!user?.id || savingKeys[key]) return;

    // Optimistically update UI
    setPreferences((prev) => ({ ...prev, [key]: newValue }));
    setSavingKeys((prev) => ({ ...prev, [key]: true }));

    try {
      const { error } = await updateNotificationPreferences(user.id, { [key]: newValue });
      if (error) {
        setPreferences((prev) => ({ ...prev, [key]: !newValue }));
        Alert.alert('Update Failed', error.message || 'Could not update notification preference.');
      }
    } catch (err: any) {
      setPreferences((prev) => ({ ...prev, [key]: !newValue }));
      Alert.alert('Error', err instanceof Error ? err.message : 'An unexpected error occurred.');
    } finally {
      setSavingKeys((prev) => ({ ...prev, [key]: false }));
    }
  };

  return (
    <View style={styles.screen}>
      <Stack.Screen
        options={{
          headerShown: true,
          title: 'Notifications',
          headerStyle: { backgroundColor: '#FFFFFF' },
          headerTintColor: Colors.light.primary,
          headerTitleStyle: { fontWeight: '700', color: '#0F172A' },
          headerBackTitle: 'Settings',
        }}
      />

      <ScrollView
        style={styles.flex}
        contentContainerStyle={[
          styles.scrollContent,
          { paddingBottom: Math.max(insets.bottom + 24, 40) },
        ]}
      >
        <Text style={styles.sectionHeader}>PUSH NOTIFICATIONS</Text>

        <View style={styles.card}>
          {NOTIFICATION_OPTIONS.map((option, index) => {
            const enabled = preferences[option.key];
            const isSaving = savingKeys[option.key];
            return (
              <React.Fragment key={option.key}>
                {index > 0 && <View style={styles.divider} />}
                <View style={styles.row}>
                  <View style={styles.rowLeft}>
                    <View style={styles.iconContainer}>
                      <Ionicons name={option.icon} size={20} color={Colors.light.primary} />
                    </View>
                    <View style={styles.textContainer}>
                      <Text style={styles.rowTitle}>{option.title}</Text>
                      <Text style={styles.rowSubtitle}>{option.subtitle}</Text>
                    </View>
                  </View>

                  {loading ? (
                    <ActivityIndicator size="small" color={Colors.light.primary} />
                  ) : (
                    <Switch
                      value={enabled}
                      onValueChange={(value) => handleToggle(option.key, value)}
                      trackColor={{ false: '#CBD5E1', true: '#93C5FD' }}
                      thumbColor={enabled ? Colors.light.primary : '#F1F5F9'}
                      disabled={isSaving}
                    />
                  )}
                </View>
              </React.Fragment>
            );
          })}
        </View>

        <View style={styles.infoCard}>
          <Ionicons
            name="information-circle-outline"
            size={18}
            color={Colors.light.primary}
            style={{ marginTop: 1 }}
          />
          <Text style={styles.infoText}>
            Turn off any category above to stop push alerts for it. You will still see all
            messages, listings, and requests inside CampusShare whenever you open the app.
          </Text>
        </View>
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: {
    flex: 1,
    backgroundColor: Colors.light.background,
  },
  flex: {
    flex: 1,
  },
  scrollContent: {
    paddingHorizontal: Spacing.md,
    paddingTop: Spacing.lg,
    gap: Spacing.md,
  },
  sectionHeader: {
    fontSize: 12,
    fontWeight: '700',
    color: Colors.light.textMuted,
    letterSpacing: 0.8,
    textTransform: 'uppercase',
    marginBottom: 4,
    paddingHorizontal: 4,
  },
  card: {
    backgroundColor: '#FFFFFF',
    borderRadius: BorderRadius.lg,
    borderWidth: 1,
    borderColor: Colors.light.border,
    paddingHorizontal: Spacing.md,
    paddingVertical: Spacing.md,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.05,
    shadowRadius: 4,
    elevation: 1,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 4,
  },
  divider: {
    height: 1,
    backgroundColor: Colors.light.border,
    marginVertical: Spacing.sm,
  },
  rowLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    flex: 1,
    marginRight: Spacing.sm,
    gap: Spacing.sm,
  },
  iconContainer: {
    width: 40,
    height: 40,
    borderRadius: BorderRadius.md,
    backgroundColor: '#EFF6FF',
    alignItems: 'center',
    justifyContent: 'center',
  },
  icon: {
    fontSize: 20,
  },
  textContainer: {
    flex: 1,
  },
  rowTitle: {
    fontSize: 15,
    fontWeight: '600',
    color: Colors.light.text,
    marginBottom: 2,
  },
  rowSubtitle: {
    fontSize: 13,
    color: Colors.light.textMuted,
    lineHeight: 18,
  },
  infoCard: {
    flexDirection: 'row',
    backgroundColor: '#F8FAFC',
    borderRadius: BorderRadius.md,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    padding: Spacing.md,
    gap: Spacing.sm,
    alignItems: 'flex-start',
  },
  infoIcon: {
    fontSize: 16,
    marginTop: 2,
  },
  infoText: {
    flex: 1,
    fontSize: 13,
    color: Colors.light.textMuted,
    lineHeight: 18,
  },
});
