import React, { useState, useEffect, useRef, useMemo } from 'react';
import {
  StyleSheet,
  Text,
  View,
  FlatList,
  TextInput,
  TouchableOpacity,
  ScrollView,
  Modal,
  KeyboardAvoidingView,
  Platform,
  ActivityIndicator,
  Alert,
  Keyboard,
  AppState,
  AppStateStatus,
  LayoutChangeEvent,
} from 'react-native';
import { Image } from 'expo-image';
import * as ImagePicker from 'expo-image-picker';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Ionicons from '@react-native-vector-icons/ionicons';
import { useLocalSearchParams, useRouter, Stack } from 'expo-router';
import { Colors } from '../../src/constants/colors';
import { BorderRadius, Spacing } from '../../src/constants/layout';
import { useAuth } from '../../src/context/AuthContext';
import { DbMessage } from '../../src/types/databaseMessage';
import {
  fetchMessages,
  fetchConversationMemberLastReadAt,
  sendMessage,
  fetchConversationDetails,
  subscribeToMessages,
  subscribeToConversationReadState,
  unsubscribeFromMessages,
  updateLastReadAt,
  setActiveChatPresence,
  clearActiveChatPresence,
  ConversationDetails,
} from '../../src/services/chatService';
import { blockUser, unblockUser, checkBlockStatus } from '../../src/services/safetyService';
import { BlockStatus } from '../../src/types/safety';
import ReportModal from '../../src/components/ReportModal';
import {
  SelectedListingImage,
  uploadCompressedChatImage,
  isChatImageExpired,
} from '../../src/utils/imageUpload';

const MAX_PENDING_IMAGES = 5;

function formatMessageTime(isoString: string): string {
  try {
    const date = new Date(isoString);
    if (isNaN(date.getTime())) return '';
    return date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  } catch {
    return '';
  }
}

export default function ChatScreen() {
  const insets = useSafeAreaInsets();
  const { id } = useLocalSearchParams<{ id: string }>();
  const router = useRouter();
  const { user } = useAuth();

  const [messages, setMessages] = useState<DbMessage[]>([]);
  const [convoDetails, setConvoDetails] = useState<ConversationDetails | null>(null);
  const [otherUserLastReadAt, setOtherUserLastReadAt] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const [inputText, setInputText] = useState<string>('');
  const [pendingImages, setPendingImages] = useState<SelectedListingImage[]>([]);
  const [viewerImageUrl, setViewerImageUrl] = useState<string | null>(null);
  const [failedImageIds, setFailedImageIds] = useState<Record<string, boolean>>({});
  const [isSending, setIsSending] = useState<boolean>(false);
  const [keyboardHeight, setKeyboardHeight] = useState<number>(0);
  const [isKeyboardVisible, setIsKeyboardVisible] = useState<boolean>(false);
  const [initialContainerHeight, setInitialContainerHeight] = useState<number>(0);
  const [currentContainerHeight, setCurrentContainerHeight] = useState<number>(0);
  const isKeyboardVisibleRef = useRef<boolean>(false);
  const lastKeyboardHeightRef = useRef<number>(0);

  const flatListRef = useRef<FlatList<DbMessage>>(null);

  // Safety state
  const [blockStatus, setBlockStatus] = useState<BlockStatus>({
    isBlocked: false,
    isBlockedBy: false,
    isBidirectional: false,
  });
  const [reportModalVisible, setReportModalVisible] = useState(false);

  // ── Keyboard Listener (Rock-solid Android & iOS positioning) ──
  useEffect(() => {
    const showSub = Keyboard.addListener(
      Platform.OS === 'ios' ? 'keyboardWillShow' : 'keyboardDidShow',
      (e) => {
        const height = e.endCoordinates.height;
        lastKeyboardHeightRef.current = height;
        isKeyboardVisibleRef.current = true;
        setKeyboardHeight(height);
        setIsKeyboardVisible(true);
        setTimeout(() => {
          flatListRef.current?.scrollToEnd({ animated: true });
        }, 50);
      }
    );

    const hideSub = Keyboard.addListener(
      Platform.OS === 'ios' ? 'keyboardWillHide' : 'keyboardDidHide',
      () => {
        isKeyboardVisibleRef.current = false;
        setKeyboardHeight(0);
        setIsKeyboardVisible(false);
      }
    );

    return () => {
      showSub.remove();
      hideSub.remove();
    };
  }, []);

  const handleContainerLayout = (event: LayoutChangeEvent) => {
    const { height } = event.nativeEvent.layout;
    if (height <= 0) return;
    setCurrentContainerHeight(height);
    if (!isKeyboardVisibleRef.current) {
      setInitialContainerHeight((prev) => (prev === 0 ? height : Math.max(prev, height)));
    }
  };

  // ── Active Chat Presence & Stale Protection ──
  useEffect(() => {
    if (!id || !user?.id) return;

    let isMounted = true;
    let heartbeatInterval: ReturnType<typeof setInterval> | null = null;

    const activate = () => {
      if (!isMounted) return;
      setActiveChatPresence(id, user.id).catch((err) => {
        console.warn('[ChatScreen] Non-critical: could not set active presence:', err);
      });
    };

    const deactivate = () => {
      clearActiveChatPresence(user.id, id).catch((err) => {
        console.warn('[ChatScreen] Non-critical: could not clear active presence:', err);
      });
    };

    // 1. Activate presence immediately when chat mounts (if app is foregrounded)
    if (AppState.currentState === 'active') {
      activate();
    }

    // 2. Heartbeat every 20s while viewing chat (keeps active_at fresh against 45s stale cutoff)
    heartbeatInterval = setInterval(() => {
      if (AppState.currentState === 'active') {
        activate();
      }
    }, 20000);

    // 3. Listen for app foreground/background transitions
    const appStateSubscription = AppState.addEventListener(
      'change',
      (nextState: AppStateStatus) => {
        if (nextState === 'active') {
          activate();
        } else if (nextState.match(/inactive|background/)) {
          deactivate();
        }
      }
    );

    return () => {
      isMounted = false;
      if (heartbeatInterval) clearInterval(heartbeatInterval);
      appStateSubscription.remove();
      deactivate();
    };
  }, [id, user?.id]);

  // ── Block Status Check ──
  useEffect(() => {
    if (!convoDetails?.otherUser?.id || !user?.id) return;
    checkBlockStatus(convoDetails.otherUser.id).then((status) => {
      setBlockStatus(status);
    });
  }, [convoDetails?.otherUser?.id, user?.id]);

  const handleConfirmUnblock = () => {
    if (!convoDetails?.otherUser) return;
    const otherUser = convoDetails.otherUser;
    Alert.alert(
      `Unblock ${otherUser.name}?`,
      'You will be able to message each other and view their listings again.',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Unblock',
          style: 'default',
          onPress: async () => {
            try {
              await unblockUser(otherUser.id);
              setBlockStatus((prev) => ({
                isBlocked: false,
                isBlockedBy: prev.isBlockedBy,
                isBidirectional: prev.isBlockedBy,
              }));
              Alert.alert('User Unblocked', `${otherUser.name} has been unblocked.`);
            } catch (e: any) {
              Alert.alert('Error', e?.message ?? 'Failed to unblock.');
            }
          },
        },
      ]
    );
  };

  const handleConfirmBlock = () => {
    if (!convoDetails?.otherUser) return;
    const otherUser = convoDetails.otherUser;
    Alert.alert(
      `Block ${otherUser.name}?`,
      'Neither of you will be able to message each other, and you will not see their listings on CampusShare.',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Block',
          style: 'destructive',
          onPress: async () => {
            try {
              await blockUser(otherUser.id);
              setBlockStatus((prev) => ({
                ...prev,
                isBlocked: true,
                isBidirectional: true,
              }));
              Alert.alert('User Blocked', `${otherUser.name} has been blocked.`);
            } catch (e: any) {
              Alert.alert('Error', e?.message ?? 'Failed to block.');
            }
          },
        },
      ]
    );
  };

  const handleOpenSafetyMenu = () => {
    if (!convoDetails?.otherUser) return;
    const otherUser = convoDetails.otherUser;
    Alert.alert('Safety Options', 'Report or manage this conversation', [
      {
        text: `Report ${otherUser.name}`,
        onPress: () => setReportModalVisible(true),
      },
      blockStatus.isBlocked
        ? {
          text: `Unblock ${otherUser.name}`,
          onPress: handleConfirmUnblock,
        }
        : {
          text: `Block ${otherUser.name}`,
          style: 'destructive' as const,
          onPress: handleConfirmBlock,
        },
      { text: 'Cancel', style: 'cancel' as const },
    ]);
  };

  // ── 1. Fetch initial data + Realtime subscription ──
  useEffect(() => {
    if (!id || !user?.id) {
      setIsLoading(false);
      return;
    }

    let isMounted = true;

    async function loadData() {
      setIsLoading(true);
      setErrorMessage(null);

      // Fetch conversation metadata (item name & participant)
      const detailsPromise = fetchConversationDetails(id, user!.id);
      // Fetch messages
      const messagesPromise = fetchMessages(id);

      const [detailsRes, messagesRes] = await Promise.all([detailsPromise, messagesPromise]);

      if (!isMounted) return;

      if (detailsRes.data) {
        setConvoDetails(detailsRes.data);
        setOtherUserLastReadAt(detailsRes.data.otherUserLastReadAt);
      }

      if (messagesRes.error) {
        console.error('[ChatScreen] Error fetching messages:', messagesRes.error);
        setErrorMessage(
          messagesRes.error.message.includes('row-level security')
            ? 'You do not have permission to access this conversation.'
            : 'Failed to load messages. Please try again.'
        );
      } else {
        setMessages(messagesRes.data || []);
        // Mark conversation as read on initial open
        updateLastReadAt(id, user!.id).catch((err) => {
          console.warn('[ChatScreen] Non-critical: could not update last_read_at on load:', err);
        });
      }

      setIsLoading(false);
    }

    loadData();

    // ── Subscribe to Realtime new message INSERT events ──
    const channel = subscribeToMessages(
      id,
      (newMsg: DbMessage) => {
        if (!isMounted) return;

        setMessages((prev) => {
          // Prevent duplicates by message id
          if (prev.some((m) => m.id === newMsg.id)) {
            return prev;
          }
          const updated = [...prev, newMsg];
          return updated.sort(
            (a, b) => new Date(a.created_at).getTime() - new Date(b.created_at).getTime()
          );
        });

        // User is actively viewing the conversation -> update active presence and last_read_at
        setActiveChatPresence(id, user.id).catch((err) => {
          console.warn('[ChatScreen] Non-critical: could not update presence on incoming message:', err);
        });

        // Auto-scroll when new message arrives
        setTimeout(() => {
          flatListRef.current?.scrollToEnd({ animated: true });
        }, 100);
      },
      (status) => {
        console.log(`[ChatScreen] Realtime channel status (${id}):`, status);
      }
    );

    return () => {
      isMounted = false;
      unsubscribeFromMessages(channel);
    };
  }, [id, user?.id]);

  useEffect(() => {
    const otherUserId = convoDetails?.otherUser?.id;
    if (!id || !otherUserId) return;

    let isMounted = true;
    const channel = subscribeToConversationReadState(
      id,
      (state) => {
        if (state.userId === otherUserId) {
          setOtherUserLastReadAt((current) => {
            if (!state.lastReadAt) return current;
            if (!current || Date.parse(state.lastReadAt) > Date.parse(current)) {
              return state.lastReadAt;
            }
            return current;
          });
        }
      },
      (status) => {
        if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') {
          console.warn(`[ChatScreen] Read receipt realtime status (${id}):`, status);
        }
      }
    );

    fetchConversationMemberLastReadAt(id, otherUserId).then(({ data, error }) => {
      if (!isMounted) return;
      if (error) {
        console.warn('[ChatScreen] Could not refresh read receipt state:', error);
        return;
      }

      setOtherUserLastReadAt((current) => {
        if (!data) return current;
        if (!current || Date.parse(data) > Date.parse(current)) return data;
        return current;
      });
    });

    return () => {
      isMounted = false;
      unsubscribeFromMessages(channel);
    };
  }, [id, convoDetails?.otherUser?.id]);

  const seenMessageId = useMemo(() => {
    if (!user?.id || !otherUserLastReadAt) return null;

    const readAt = Date.parse(otherUserLastReadAt);
    if (!Number.isFinite(readAt)) return null;

    for (let index = messages.length - 1; index >= 0; index -= 1) {
      const message = messages[index];
      if (
        message.sender_id === user.id &&
        Date.parse(message.created_at) <= readAt
      ) {
        return message.id;
      }
    }

    return null;
  }, [messages, otherUserLastReadAt, user?.id]);

  // ── 2. Scroll to bottom on load / new messages ──
  const handleScrollToEnd = () => {
    if (messages.length > 0) {
      flatListRef.current?.scrollToEnd({ animated: true });
    }
  };

  // ── 3. Photo Picking & Send message ──
  const appendSelectedAssets = (assets: ImagePicker.ImagePickerAsset[]) => {
    setPendingImages((prev) => {
      const remaining = MAX_PENDING_IMAGES - prev.length;
      if (remaining <= 0) return prev;
      const mapped: SelectedListingImage[] = assets.slice(0, remaining).map((asset) => ({
        uri: asset.uri,
        width: asset.width,
        mimeType: asset.mimeType || 'image/jpeg',
      }));
      return [...prev, ...mapped];
    });
  };

  const handleTakePhoto = async () => {
    if (pendingImages.length >= MAX_PENDING_IMAGES) {
      Alert.alert('Limit Reached', `You can attach up to ${MAX_PENDING_IMAGES} photos at once.`);
      return;
    }

    try {
      const { status } = await ImagePicker.requestCameraPermissionsAsync();
      if (status !== 'granted') {
        Alert.alert(
          'Permission Needed',
          'Camera permission is required to take and share photos in chat.'
        );
        return;
      }

      const result = await ImagePicker.launchCameraAsync({
        mediaTypes: ['images'],
        allowsEditing: false,
        quality: 0.85,
      });

      if (!result.canceled && result.assets && result.assets.length > 0) {
        appendSelectedAssets(result.assets);
      }
    } catch (err) {
      console.warn('[ChatScreen] Error taking photo:', err);
      Alert.alert('Camera Error', 'Could not open camera. Please try again.');
    }
  };

  const handlePickFromGallery = async () => {
    const remainingSlots = MAX_PENDING_IMAGES - pendingImages.length;
    if (remainingSlots <= 0) {
      Alert.alert('Limit Reached', `You can attach up to ${MAX_PENDING_IMAGES} photos at once.`);
      return;
    }

    try {
      const { status } = await ImagePicker.requestMediaLibraryPermissionsAsync();
      if (status !== 'granted') {
        Alert.alert(
          'Permission Needed',
          'Photo library permission is required to select images.'
        );
        return;
      }

      const result = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ['images'],
        allowsMultipleSelection: true,
        selectionLimit: remainingSlots,
        quality: 0.85,
      });

      if (!result.canceled && result.assets && result.assets.length > 0) {
        appendSelectedAssets(result.assets);
      }
    } catch (err) {
      console.warn('[ChatScreen] Error selecting image from gallery:', err);
      Alert.alert('Gallery Error', 'Could not open photo library. Please try again.');
    }
  };

  const handleOpenPhotoPicker = () => {
    if (isSending || isLoading || !!errorMessage) return;
    if (pendingImages.length >= MAX_PENDING_IMAGES) {
      Alert.alert('Limit Reached', `You can attach up to ${MAX_PENDING_IMAGES} photos at once.`);
      return;
    }

    Alert.alert('Share Photo', 'Take a photo or choose from your gallery.', [
      { text: 'Take Photo', onPress: handleTakePhoto },
      { text: 'Choose from Gallery', onPress: handlePickFromGallery },
      { text: 'Cancel', style: 'cancel' },
    ]);
  };

  const handleRemovePendingImage = (index: number) => {
    setPendingImages((prev) => prev.filter((_, idx) => idx !== index));
  };

  const handleSend = async () => {
    const textToSend = inputText.trim();
    const imagesToSend = [...pendingImages];
    if ((!textToSend && imagesToSend.length === 0) || isSending) return;

    if (!user?.id || !id) {
      Alert.alert('Error', 'You must be signed in to send a message.');
      return;
    }

    setIsSending(true);

    try {
      const sentMessages: DbMessage[] = [];

      if (imagesToSend.length === 0) {
        const { data: newMsg, error } = await sendMessage(id, user.id, textToSend);
        if (error || !newMsg) {
          throw error || new Error('Could not send message.');
        }
        sentMessages.push(newMsg);
      } else {
        const uploadedImages = await Promise.all(
          imagesToSend.map((img) => uploadCompressedChatImage(user.id, id, img))
        );

        for (let i = 0; i < uploadedImages.length; i++) {
          const isLastImage = i === uploadedImages.length - 1;
          const caption = isLastImage ? textToSend : '';
          const { data: newMsg, error } = await sendMessage(
            id,
            user.id,
            caption,
            uploadedImages[i].publicUrl
          );
          if (error || !newMsg) {
            throw error || new Error('Could not send photo.');
          }
          sentMessages.push(newMsg);
        }
      }

      setMessages((prev) => {
        const existingIds = new Set(prev.map((m) => m.id));
        const uniqueNew = sentMessages.filter((m) => !existingIds.has(m.id));
        return [...prev, ...uniqueNew];
      });
      setInputText('');
      setPendingImages([]);

      // Update sender's read timestamp
      updateLastReadAt(id, user.id).catch((err) => {
        console.warn('[ChatScreen] Non-critical: could not update last_read_at on send:', err);
      });

      // Ensure view scrolls to the newly sent message
      setTimeout(() => {
        flatListRef.current?.scrollToEnd({ animated: true });
      }, 100);
    } catch (err: any) {
      console.error('[ChatScreen] Error sending message:', err);
      Alert.alert('Send Error', err?.message || 'Could not send message. Please try again.');
    } finally {
      setIsSending(false);
    }
  };

  // Check if native Android windowSoftInputMode already shrunk the window:
  const windowShrinkage =
    Platform.OS === 'android' && initialContainerHeight > 0 && currentContainerHeight > 0
      ? Math.max(0, initialContainerHeight - currentContainerHeight)
      : 0;

  // In edge-to-edge Android, IME covers keyboardHeight + insets.bottom.
  // Subtract any amount the window already shrunk to prevent double-shifting:
  const effectiveKeyboardHeight =
    keyboardHeight > 0
      ? keyboardHeight
      : isKeyboardVisible && lastKeyboardHeightRef.current > 0
        ? lastKeyboardHeightRef.current
        : 0;

  const androidBottomOffset =
    Platform.OS === 'android' && effectiveKeyboardHeight > 0
      ? Math.max(0, effectiveKeyboardHeight + insets.bottom - windowShrinkage)
      : 0;

  const headerTitle = convoDetails?.otherUser?.name || 'Chat';
  const headerSubtitle = convoDetails?.title
    ? convoDetails.title
    : convoDetails?.otherUser?.branch || null;

  // ── Render Message Bubble ──
  const renderMessageItem = ({ item }: { item: DbMessage }) => {
    const isMe = item.sender_id === user?.id;
    const isSeen = isMe && item.id === seenMessageId;
    const hasText = item.message.trim().length > 0;
    const expired = isChatImageExpired(item.created_at, item.image_url, item.image_expired);
    const showExpiredPlaceholder = expired || (!!item.image_url && !!failedImageIds[item.id]);
    const hasActiveImage = !!item.image_url && !showExpiredPlaceholder;
    const hasVisualSlot = hasActiveImage || showExpiredPlaceholder;

    return (
      <View style={[styles.messageRow, isMe ? styles.messageRowMe : styles.messageRowOther]}>
        <View style={styles.messageColumn}>
          <View
            style={[
              styles.bubble,
              isMe ? styles.bubbleMe : styles.bubbleOther,
              hasVisualSlot && styles.bubbleWithImage,
            ]}
          >
            {hasActiveImage && (
              <TouchableOpacity
                activeOpacity={0.9}
                onPress={() => setViewerImageUrl(item.image_url!)}
                accessibilityRole="button"
                accessibilityLabel="View full size photo"
              >
                <Image
                  source={{ uri: item.image_url! }}
                  style={styles.messageImage}
                  contentFit="cover"
                  cachePolicy="disk"
                  transition={150}
                  onError={() =>
                    setFailedImageIds((prev) => ({ ...prev, [item.id]: true }))
                  }
                />
              </TouchableOpacity>
            )}
            {showExpiredPlaceholder && (
              <View
                style={[
                  styles.expiredImageBox,
                  isMe ? styles.expiredImageBoxMe : styles.expiredImageBoxOther,
                ]}
              >
                <Ionicons
                  name="time-outline"
                  size={18}
                  color={isMe ? 'rgba(255, 255, 255, 0.85)' : '#64748B'}
                />
                <Text
                  style={[
                    styles.expiredImageText,
                    isMe ? styles.expiredImageTextMe : styles.expiredImageTextOther,
                  ]}
                >
                  Photo expired
                </Text>
              </View>
            )}
            {hasText && (
              <Text
                style={[
                  styles.messageText,
                  isMe ? styles.messageTextMe : styles.messageTextOther,
                  hasVisualSlot && styles.messageCaption,
                ]}
              >
                {item.message}
              </Text>
            )}
            <Text
              style={[
                styles.timeText,
                isMe ? styles.timeTextMe : styles.timeTextOther,
                hasVisualSlot && styles.timeTextWithImage,
              ]}
            >
              {formatMessageTime(item.created_at)}
            </Text>
          </View>
          {isSeen && <Text style={styles.seenText}>Seen</Text>}
        </View>
      </View>
    );
  };

  return (
    <View style={styles.screen}>
      <Stack.Screen
        options={{
          headerShown: true,
          headerBackTitle: 'Back',
          headerTitleAlign: 'left',
          headerStyle: {
            backgroundColor: '#FFFFFF',
          },
          headerTintColor: Colors.light.primary,
          headerTitle: () => (
            <View style={styles.headerTitleContainer}>
              <Text style={styles.headerTitleText} numberOfLines={1}>
                {headerTitle}
              </Text>
              {headerSubtitle && (
                <Text style={styles.headerSubtitleText} numberOfLines={1}>
                  {headerSubtitle}
                </Text>
              )}
            </View>
          ),
          headerRight: convoDetails?.otherUser
            ? () => (
              <TouchableOpacity
                onPress={handleOpenSafetyMenu}
                hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
                style={{ paddingHorizontal: 12 }}
              >
                <Ionicons name="ellipsis-vertical" size={20} color="#0F172A" />
              </TouchableOpacity>
            )
            : undefined,
        }}
      />

      <KeyboardAvoidingView
        style={styles.keyboardContainer}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        keyboardVerticalOffset={Platform.OS === 'ios' ? 90 : 0}
      >
        <View
          style={[
            styles.mainContent,
            Platform.OS === 'android' && { paddingBottom: androidBottomOffset },
          ]}
          onLayout={handleContainerLayout}
        >
          {/* Blocked user banner */}
          {blockStatus.isBidirectional && (
            <View style={styles.blockedBanner}>
              <View style={styles.blockedBannerContent}>
                <Ionicons name="ban-outline" size={16} color="#DC2626" />
                <Text style={styles.blockedBannerText}>
                  {blockStatus.isBlocked
                    ? 'You have blocked this user.'
                    : 'You cannot message this user due to campus safety and blocking policies.'}
                </Text>
                {blockStatus.isBlocked && (
                  <TouchableOpacity
                    style={styles.unblockBannerButton}
                    onPress={handleConfirmUnblock}
                    activeOpacity={0.8}
                  >
                    <Text style={styles.unblockBannerButtonText}>Unblock</Text>
                  </TouchableOpacity>
                )}
              </View>
            </View>
          )}

          {/* Inactive Item Status Banner in Chat */}
          {convoDetails?.itemStatus && convoDetails.itemStatus !== 'active' && (
            <TouchableOpacity
              style={styles.itemStatusBanner}
              activeOpacity={0.8}
              onPress={() => {
                if (convoDetails.listingId) {
                  router.push(`/listing/${convoDetails.listingId}`);
                } else if (convoDetails.requestId) {
                  router.push(`/request/${convoDetails.requestId}`);
                }
              }}
            >
              <View style={styles.itemStatusLeft}>
                <Ionicons
                  name={
                    convoDetails.itemStatus === 'fulfilled' || convoDetails.itemStatus === 'given'
                      ? 'checkmark-circle-outline'
                      : 'information-circle-outline'
                  }
                  size={16}
                  color="#92400E"
                />
                <Text style={styles.itemStatusBannerText} numberOfLines={1}>
                  {convoDetails.itemStatus === 'rented'
                    ? 'Item is currently rented out.'
                    : convoDetails.itemStatus === 'sold'
                      ? 'Item has been sold.'
                      : convoDetails.itemStatus === 'given'
                        ? 'Item has been given away.'
                        : convoDetails.itemStatus === 'fulfilled'
                          ? 'Request has been fulfilled.'
                          : 'Post has been cancelled.'}
                </Text>
              </View>
              <Text style={styles.itemStatusBannerAction}>View Details ›</Text>
            </TouchableOpacity>
          )}

          {isLoading ? (
            <View style={styles.centerContainer}>
              <ActivityIndicator size="large" color={Colors.light.primary} />
              <Text style={styles.loadingText}>Loading conversation...</Text>
            </View>
          ) : errorMessage ? (
            <View style={styles.centerContainer}>
              <Ionicons
                name="alert-circle-outline"
                size={42}
                color="#D97706"
                style={styles.errorIcon}
              />
              <Text style={styles.errorTitle}>Conversation Error</Text>
              <Text style={styles.errorSubtitle}>{errorMessage}</Text>
              <TouchableOpacity
                style={styles.backButton}
                onPress={() => router.back()}
                activeOpacity={0.8}
              >
                <Text style={styles.backButtonText}>← Go Back</Text>
              </TouchableOpacity>
            </View>
          ) : (
            <FlatList
              ref={flatListRef}
              style={styles.messageList}
              data={messages}
              keyExtractor={(item) => item.id}
              renderItem={renderMessageItem}
              contentContainerStyle={[
                styles.messageListContent,
                messages.length === 0 && styles.emptyListContent,
              ]}
              onContentSizeChange={handleScrollToEnd}
              onLayout={handleScrollToEnd}
              keyboardShouldPersistTaps="handled"
              keyboardDismissMode="on-drag"
              ListEmptyComponent={
                <View style={styles.emptyContainer}>
                  <View style={styles.emptyIconCircle}>
                    <Ionicons name="chatbubbles-outline" size={28} color={Colors.light.primary} />
                  </View>
                  <Text style={styles.emptyTitle}>No messages yet</Text>
                  <Text style={styles.emptySubtitle}>
                    Say hello to {convoDetails?.otherUser?.name || 'start the chat'}!
                  </Text>
                </View>
              }
            />
          )}

          {/* Input Bar / Composer */}
          <View
            style={[
              styles.composerWrapper,
              {
                paddingBottom:
                  isKeyboardVisible || keyboardHeight > 0
                    ? 8
                    : Math.max(insets.bottom, 10),
              },
            ]}
          >
            {blockStatus.isBlocked ? (
              <View style={styles.blockedComposer}>
                <Text style={styles.blockedComposerText} numberOfLines={2}>
                  You blocked this user.
                </Text>
                <TouchableOpacity
                  style={styles.unblockComposerButton}
                  onPress={handleConfirmUnblock}
                  activeOpacity={0.8}
                >
                  <Text style={styles.unblockComposerButtonText}>Unblock to Chat</Text>
                </TouchableOpacity>
              </View>
            ) : blockStatus.isBlockedBy ? (
              <View style={styles.blockedComposer}>
                <Text style={styles.blockedComposerText}>
                  You cannot message this user due to campus safety policies.
                </Text>
              </View>
            ) : (
              <View>
                {/* Pending Photo Preview Strip */}
                {pendingImages.length > 0 && (
                  <View style={styles.previewStrip}>
                    <ScrollView
                      horizontal
                      showsHorizontalScrollIndicator={false}
                      contentContainerStyle={styles.previewStripContent}
                      keyboardShouldPersistTaps="handled"
                    >
                      {pendingImages.map((img, index) => (
                        <View key={`${img.uri}-${index}`} style={styles.previewThumbWrapper}>
                          <Image
                            source={{ uri: img.uri }}
                            style={styles.previewThumb}
                            contentFit="cover"
                          />
                          {!isSending && (
                            <TouchableOpacity
                              style={styles.previewRemoveBtn}
                              onPress={() => handleRemovePendingImage(index)}
                              hitSlop={{ top: 6, bottom: 6, left: 6, right: 6 }}
                              accessibilityRole="button"
                              accessibilityLabel="Remove selected photo"
                            >
                              <Ionicons name="close" size={13} color="#FFFFFF" />
                            </TouchableOpacity>
                          )}
                        </View>
                      ))}
                      {pendingImages.length < MAX_PENDING_IMAGES && !isSending && (
                        <TouchableOpacity
                          style={styles.previewAddMoreBtn}
                          onPress={handleOpenPhotoPicker}
                          activeOpacity={0.75}
                          accessibilityRole="button"
                          accessibilityLabel="Add more photos"
                        >
                          <Text style={styles.previewAddMoreText}>+</Text>
                        </TouchableOpacity>
                      )}
                    </ScrollView>
                  </View>
                )}

                <View style={styles.inputContainer}>
                  <TouchableOpacity
                    style={[
                      styles.attachButton,
                      (isSending || isLoading || !!errorMessage) && styles.attachButtonDisabled,
                    ]}
                    onPress={handleOpenPhotoPicker}
                    disabled={isSending || isLoading || !!errorMessage}
                    activeOpacity={0.75}
                    accessibilityRole="button"
                    accessibilityLabel="Take or choose photo"
                  >
                    <Ionicons name="camera-outline" size={22} color="#475569" />
                  </TouchableOpacity>
                  <TextInput
                    style={styles.textInput}
                    placeholder={
                      pendingImages.length > 0 ? 'Add a caption (optional)...' : 'Type a message...'
                    }
                    placeholderTextColor="#94A3B8"
                    value={inputText}
                    onChangeText={setInputText}
                    onFocus={() => {
                      isKeyboardVisibleRef.current = true;
                      setIsKeyboardVisible(true);
                      if (lastKeyboardHeightRef.current > 0) {
                        setKeyboardHeight(lastKeyboardHeightRef.current);
                      }
                      setTimeout(() => {
                        flatListRef.current?.scrollToEnd({ animated: true });
                      }, 50);
                    }}
                    multiline
                    maxLength={1000}
                    editable={!isLoading && !errorMessage && !isSending}
                  />
                  <TouchableOpacity
                    style={[
                      styles.sendButton,
                      ((!inputText.trim() && pendingImages.length === 0) ||
                        isSending ||
                        isLoading ||
                        !!errorMessage) &&
                      styles.sendButtonDisabled,
                    ]}
                    onPress={handleSend}
                    disabled={
                      (!inputText.trim() && pendingImages.length === 0) ||
                      isSending ||
                      isLoading ||
                      !!errorMessage
                    }
                    activeOpacity={0.8}
                  >
                    {isSending ? (
                      <ActivityIndicator size="small" color="#FFFFFF" />
                    ) : (
                      <Ionicons name="send" size={17} color="#FFFFFF" style={{ marginLeft: 2 }} />
                    )}
                  </TouchableOpacity>
                </View>
              </View>
            )}
          </View>
        </View>
      </KeyboardAvoidingView>

      {/* Full-screen Photo Viewer Modal */}
      <Modal
        visible={!!viewerImageUrl}
        transparent
        animationType="fade"
        onRequestClose={() => setViewerImageUrl(null)}
      >
        <View style={styles.viewerOverlay}>
          <TouchableOpacity
            style={[styles.viewerCloseBtn, { top: Math.max(insets.top, 16) + 8 }]}
            onPress={() => setViewerImageUrl(null)}
            activeOpacity={0.8}
            accessibilityRole="button"
            accessibilityLabel="Close photo viewer"
          >
            <Ionicons name="close" size={22} color="#FFFFFF" />
          </TouchableOpacity>
          {viewerImageUrl && (
            <Image
              source={{ uri: viewerImageUrl }}
              style={styles.viewerImage}
              contentFit="contain"
              cachePolicy="disk"
            />
          )}
        </View>
      </Modal>

      {/* Safety Report Modal */}
      {convoDetails?.otherUser && (
        <ReportModal
          visible={reportModalVisible}
          onClose={() => setReportModalVisible(false)}
          targetType="user"
          targetId={convoDetails.otherUser.id}
          targetLabel={convoDetails.otherUser.name}
        />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  screen: {
    flex: 1,
    backgroundColor: '#F8FAFC',
  },
  keyboardContainer: {
    flex: 1,
  },
  mainContent: {
    flex: 1,
  },
  headerTitleContainer: {
    justifyContent: 'center',
  },
  headerTitleText: {
    fontSize: 16,
    fontWeight: '700',
    color: '#0F172A',
  },
  headerSubtitleText: {
    fontSize: 12,
    color: '#64748B',
    marginTop: 1,
  },
  centerContainer: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: Spacing.xl,
    gap: 8,
  },
  loadingText: {
    fontSize: 14,
    color: '#64748B',
    marginTop: 8,
  },
  errorIcon: {
    marginBottom: 8,
  },
  errorTitle: {
    fontSize: 18,
    fontWeight: '700',
    color: '#0F172A',
  },
  errorSubtitle: {
    fontSize: 14,
    color: '#64748B',
    textAlign: 'center',
    marginBottom: 16,
  },
  backButton: {
    backgroundColor: Colors.light.primary,
    paddingHorizontal: 20,
    paddingVertical: 10,
    borderRadius: BorderRadius.md,
  },
  backButtonText: {
    color: '#FFFFFF',
    fontWeight: '700',
    fontSize: 14,
  },

  // Message List
  messageList: {
    flex: 1,
  },
  messageListContent: {
    paddingHorizontal: Spacing.md,
    paddingVertical: Spacing.md,
  },
  emptyListContent: {
    flexGrow: 1,
    justifyContent: 'center',
  },
  messageRow: {
    marginVertical: 4,
    flexDirection: 'row',
  },
  messageRowMe: {
    justifyContent: 'flex-end',
  },
  messageRowOther: {
    justifyContent: 'flex-start',
  },
  messageColumn: {
    maxWidth: '78%',
  },
  bubble: {
    maxWidth: '100%',
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderRadius: BorderRadius.lg,
  },
  bubbleWithImage: {
    paddingHorizontal: 6,
    paddingTop: 6,
    paddingBottom: 8,
  },
  messageImage: {
    width: 220,
    height: 220,
    borderRadius: BorderRadius.md,
    backgroundColor: '#E2E8F0',
  },
  expiredImageBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderRadius: BorderRadius.md,
    borderWidth: 1,
    borderStyle: 'dashed',
  },
  expiredImageBoxMe: {
    backgroundColor: 'rgba(255, 255, 255, 0.12)',
    borderColor: 'rgba(255, 255, 255, 0.35)',
  },
  expiredImageBoxOther: {
    backgroundColor: '#F8FAFC',
    borderColor: '#CBD5E1',
  },
  expiredImageText: {
    fontSize: 13,
    fontStyle: 'italic',
    fontWeight: '500',
  },
  expiredImageTextMe: {
    color: 'rgba(255, 255, 255, 0.85)',
  },
  expiredImageTextOther: {
    color: '#64748B',
  },
  messageCaption: {
    marginTop: 8,
    paddingHorizontal: 6,
  },
  timeTextWithImage: {
    paddingHorizontal: 6,
  },
  bubbleMe: {
    backgroundColor: Colors.light.primary,
    borderBottomRightRadius: 2,
  },
  bubbleOther: {
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    borderBottomLeftRadius: 2,
    shadowColor: '#000000',
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.05,
    shadowRadius: 2,
    elevation: 1,
  },
  messageText: {
    fontSize: 15,
    lineHeight: 20,
  },
  messageTextMe: {
    color: '#FFFFFF',
  },
  messageTextOther: {
    color: '#0F172A',
  },
  timeText: {
    fontSize: 10,
    marginTop: 4,
    alignSelf: 'flex-end',
  },
  timeTextMe: {
    color: 'rgba(255, 255, 255, 0.75)',
  },
  timeTextOther: {
    color: '#94A3B8',
  },
  seenText: {
    fontSize: 11,
    fontWeight: '600',
    color: '#64748B',
    marginTop: 3,
    marginRight: 2,
    alignSelf: 'flex-end',
  },

  // Empty State
  emptyContainer: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: Spacing.xl,
  },
  emptyIconCircle: {
    width: 64,
    height: 64,
    borderRadius: 32,
    backgroundColor: '#EFF6FF',
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 16,
    borderWidth: 1,
    borderColor: '#DBEAFE',
  },
  emptyIcon: {
    fontSize: 28,
  },
  emptyTitle: {
    fontSize: 17,
    fontWeight: '700',
    color: '#1E293B',
    marginBottom: 4,
  },
  emptySubtitle: {
    fontSize: 13,
    color: '#64748B',
    textAlign: 'center',
  },

  // Bottom Input
  composerWrapper: {
    backgroundColor: '#FFFFFF',
    borderTopWidth: 1,
    borderTopColor: '#E2E8F0',
  },
  previewStrip: {
    borderBottomWidth: 1,
    borderBottomColor: '#F1F5F9',
    backgroundColor: '#F8FAFC',
    paddingVertical: 8,
  },
  previewStripContent: {
    paddingHorizontal: Spacing.md,
    gap: 10,
    alignItems: 'center',
  },
  previewThumbWrapper: {
    position: 'relative',
    width: 64,
    height: 64,
  },
  previewThumb: {
    width: 64,
    height: 64,
    borderRadius: BorderRadius.md,
    backgroundColor: '#E2E8F0',
  },
  previewRemoveBtn: {
    position: 'absolute',
    top: -6,
    right: -6,
    width: 22,
    height: 22,
    borderRadius: 11,
    backgroundColor: '#0F172A',
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1.5,
    borderColor: '#FFFFFF',
  },
  previewRemoveText: {
    color: '#FFFFFF',
    fontSize: 11,
    fontWeight: '700',
  },
  previewAddMoreBtn: {
    width: 64,
    height: 64,
    borderRadius: BorderRadius.md,
    borderWidth: 1.5,
    borderStyle: 'dashed',
    borderColor: '#CBD5E1',
    backgroundColor: '#FFFFFF',
    alignItems: 'center',
    justifyContent: 'center',
  },
  previewAddMoreText: {
    fontSize: 26,
    color: '#64748B',
    fontWeight: '400',
  },
  inputContainer: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    paddingHorizontal: Spacing.md,
    paddingVertical: 10,
    gap: 8,
  },
  attachButton: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: '#F1F5F9',
    alignItems: 'center',
    justifyContent: 'center',
  },
  attachButtonDisabled: {
    opacity: 0.5,
  },
  attachIcon: {
    fontSize: 19,
  },
  textInput: {
    flex: 1,
    minHeight: 40,
    maxHeight: 120,
    backgroundColor: '#F1F5F9',
    borderRadius: 20,
    paddingHorizontal: 16,
    paddingTop: Platform.OS === 'ios' ? 10 : 8,
    paddingBottom: Platform.OS === 'ios' ? 10 : 8,
    fontSize: 15,
    color: '#0F172A',
  },
  sendButton: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: Colors.light.primary,
    alignItems: 'center',
    justifyContent: 'center',
  },
  sendButtonDisabled: {
    backgroundColor: '#CBD5E1',
    opacity: 0.7,
  },
  sendIcon: {
    color: '#FFFFFF',
    fontSize: 16,
    fontWeight: 'bold',
    marginLeft: 2,
  },

  // Blocked banner
  blockedBanner: {
    backgroundColor: '#FEF2F2',
    borderBottomWidth: 1,
    borderBottomColor: '#FECACA',
    paddingHorizontal: Spacing.md,
    paddingVertical: 10,
  },
  blockedBannerContent: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    flexWrap: 'wrap',
    gap: 8,
  },
  blockedBannerText: {
    fontSize: 13,
    color: '#DC2626',
    textAlign: 'center',
    fontWeight: '500',
    lineHeight: 18,
  },
  unblockBannerButton: {
    backgroundColor: '#DC2626',
    paddingHorizontal: 12,
    paddingVertical: 4,
    borderRadius: BorderRadius.full,
  },
  unblockBannerButtonText: {
    color: '#FFFFFF',
    fontSize: 12,
    fontWeight: '700',
  },

  // Blocked composer
  blockedComposer: {
    backgroundColor: '#F1F5F9',
    borderRadius: BorderRadius.lg,
    paddingVertical: 12,
    paddingHorizontal: 16,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    width: '100%',
  },
  blockedComposerText: {
    color: '#64748B',
    fontSize: 13,
    fontWeight: '500',
    flex: 1,
    lineHeight: 18,
  },
  unblockComposerButton: {
    backgroundColor: Colors.light.primary,
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: BorderRadius.full,
    marginLeft: 8,
  },
  unblockComposerButtonText: {
    color: '#FFFFFF',
    fontSize: 12,
    fontWeight: '700',
  },

  // Item status banner
  itemStatusBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: '#FFFBEB',
    paddingHorizontal: Spacing.md,
    paddingVertical: 10,
    borderBottomWidth: 1,
    borderBottomColor: '#FDE68A',
  },
  itemStatusLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    flex: 1,
  },
  itemStatusBannerText: {
    fontSize: 13,
    fontWeight: '600',
    color: '#92400E',
    flex: 1,
  },
  itemStatusBannerAction: {
    fontSize: 12,
    fontWeight: '700',
    color: Colors.light.primary,
    marginLeft: 8,
  },

  // Full-screen Image Viewer
  viewerOverlay: {
    flex: 1,
    backgroundColor: 'rgba(0, 0, 0, 0.94)',
    justifyContent: 'center',
    alignItems: 'center',
  },
  viewerCloseBtn: {
    position: 'absolute',
    right: 16,
    zIndex: 10,
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: 'rgba(255, 255, 255, 0.18)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  viewerCloseText: {
    color: '#FFFFFF',
    fontSize: 18,
    fontWeight: '700',
  },
  viewerImage: {
    width: '100%',
    height: '82%',
  },
});
