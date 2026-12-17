import React, { useEffect, useState } from 'react';
import {
  Modal,
  View,
  Text,
  TouchableOpacity,
  StyleSheet,
  Platform,
  Linking,
} from 'react-native';
import Constants from 'expo-constants';
import Ionicons from '@react-native-vector-icons/ionicons';
import { supabase } from '../lib/supabase';
import { Colors } from '../constants/colors';
import { BorderRadius, Spacing } from '../constants/layout';

interface AppConfigRow {
  latest_version_code: number;
  min_supported_version_code: number;
  update_title: string;
  update_message: string;
  play_store_url: string;
}

const DEFAULT_PLAY_STORE_URL =
  'https://play.google.com/store/apps/details?id=com.nitcampus.app';
const MARKET_PLAY_STORE_URL = 'market://details?id=com.nitcampus.app';

export default function AppUpdateModal() {
  const [config, setConfig] = useState<AppConfigRow | null>(null);
  const [isForceUpdate, setIsForceUpdate] = useState(false);
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    if (Platform.OS !== 'android') return;

    let isMounted = true;

    async function checkVersion() {
      try {
        const installedVersionCode =
          Constants.expoConfig?.android?.versionCode ?? 1;

        const { data, error } = await supabase
          .from('app_config')
          .select(
            'latest_version_code, min_supported_version_code, update_title, update_message, play_store_url'
          )
          .eq('id', 'android')
          .maybeSingle();

        if (!isMounted || error || !data) return;

        const row = data as AppConfigRow;
        if (installedVersionCode < row.min_supported_version_code) {
          setConfig(row);
          setIsForceUpdate(true);
          setVisible(true);
        } else if (installedVersionCode < row.latest_version_code) {
          setConfig(row);
          setIsForceUpdate(false);
          setVisible(true);
        }
      } catch {
        // Non-critical check — never block app startup on network failure
      }
    }

    void checkVersion();
    return () => {
      isMounted = false;
    };
  }, []);

  const handleOpenPlayStore = async () => {
    const fallbackUrl = config?.play_store_url || DEFAULT_PLAY_STORE_URL;
    try {
      const canOpenMarket = await Linking.canOpenURL(MARKET_PLAY_STORE_URL);
      if (canOpenMarket) {
        await Linking.openURL(MARKET_PLAY_STORE_URL);
        return;
      }
      await Linking.openURL(fallbackUrl);
    } catch {
      await Linking.openURL(fallbackUrl).catch(() => {});
    }
  };

  if (!visible || !config) return null;

  return (
    <Modal
      visible={visible}
      transparent
      animationType="fade"
      onRequestClose={isForceUpdate ? undefined : () => setVisible(false)}
    >
      <View style={styles.overlay}>
        <View style={styles.card}>
          <View style={styles.iconCircle}>
            <Ionicons
              name="arrow-up-circle-outline"
              size={34}
              color={Colors.light.primary}
            />
          </View>

          <Text style={styles.title}>
            {isForceUpdate ? 'Update Required' : config.update_title || 'Update Available'}
          </Text>
          <Text style={styles.message}>
            {config.update_message ||
              'A new version of CampusShare is available on Google Play with new features and improvements.'}
          </Text>

          <TouchableOpacity
            style={styles.updateButton}
            onPress={() => void handleOpenPlayStore()}
            activeOpacity={0.85}
          >
            <Text style={styles.updateButtonText}>Update on Play Store</Text>
          </TouchableOpacity>

          {!isForceUpdate && (
            <TouchableOpacity
              style={styles.laterButton}
              onPress={() => setVisible(false)}
              activeOpacity={0.7}
            >
              <Text style={styles.laterButtonText}>Later</Text>
            </TouchableOpacity>
          )}
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  overlay: {
    flex: 1,
    backgroundColor: 'rgba(15, 23, 42, 0.58)',
    justifyContent: 'center',
    alignItems: 'center',
    padding: Spacing.lg,
  },
  card: {
    backgroundColor: '#FFFFFF',
    borderRadius: BorderRadius.xl,
    padding: Spacing.xl,
    width: '100%',
    maxWidth: 360,
    alignItems: 'center',
    shadowColor: '#000000',
    shadowOffset: { width: 0, height: 10 },
    shadowOpacity: 0.16,
    shadowRadius: 20,
    elevation: 8,
  },
  iconCircle: {
    width: 60,
    height: 60,
    borderRadius: 30,
    backgroundColor: '#EFF6FF',
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: Spacing.md,
  },
  title: {
    fontSize: 19,
    fontWeight: '800',
    color: Colors.light.text,
    textAlign: 'center',
    marginBottom: Spacing.xs,
  },
  message: {
    fontSize: 14,
    color: Colors.light.textMuted,
    textAlign: 'center',
    lineHeight: 20,
    marginBottom: Spacing.lg,
  },
  updateButton: {
    width: '100%',
    backgroundColor: Colors.light.primary,
    paddingVertical: 13,
    borderRadius: BorderRadius.md,
    alignItems: 'center',
    justifyContent: 'center',
  },
  updateButtonText: {
    color: '#FFFFFF',
    fontSize: 15,
    fontWeight: '700',
  },
  laterButton: {
    width: '100%',
    paddingVertical: 11,
    marginTop: 6,
    alignItems: 'center',
    justifyContent: 'center',
  },
  laterButtonText: {
    color: Colors.light.textMuted,
    fontSize: 14,
    fontWeight: '600',
  },
});
