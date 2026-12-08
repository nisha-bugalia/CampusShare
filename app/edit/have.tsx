import React, { useState, useEffect } from 'react';
import {
  StyleSheet,
  Text,
  View,
  TextInput,
  TouchableOpacity,
  ScrollView,
  KeyboardAvoidingView,
  Platform,
  Alert,
  ActivityIndicator,
  Modal,
} from 'react-native';
import { Image } from 'expo-image';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Stack, useRouter, useLocalSearchParams } from 'expo-router';
import * as ImagePicker from 'expo-image-picker';
import Ionicons, { type IoniconsIconName } from '@react-native-vector-icons/ionicons';
import { Colors } from '../../src/constants/colors';
import { Spacing, BorderRadius } from '../../src/constants/layout';
import { ListingCategory, RentalUnit } from '../../src/types/listing';
import { useAuth } from '../../src/context/AuthContext';
import { useMarketplace } from '../../src/context/MarketplaceContext';
import { supabase } from '../../src/lib/supabase';
import { NIT_HOSTELS, NITHostel } from '../../src/constants/campus';
import {
  SelectedListingImage,
  uploadCompressedListingImage,
} from '../../src/utils/imageUpload';

// ─── Types ───────────────────────────────────────────────────────────────────

type Mode = 'RENT' | 'SELL' | 'FREE' | null;
type Category = Exclude<ListingCategory, 'All'> | null;
type Hostel = NITHostel | null;

type SelectedImage = SelectedListingImage;

interface FormErrors {
  itemName?: string;
  category?: string;
  mode?: string;
  price?: string;
  description?: string;
  hostel?: string;
}

// ─── Constants ───────────────────────────────────────────────────────────────

const CATEGORIES: Exclude<ListingCategory, 'All'>[] = [
  'Books', 'Electronics', 'Clothing', 'Lab Equipment', 'Sports', 'Other',
] as Exclude<ListingCategory, 'All'>[];

// ─── Component ───────────────────────────────────────────────────────────────

export default function EditHaveScreen() {
  const router = useRouter();
  const { id } = useLocalSearchParams<{ id: string }>();
  const { user } = useAuth();
  const { refresh } = useMarketplace();

  const [isLoading, setIsLoading] = useState(true);
  const [itemName, setItemName] = useState('');
  const [category, setCategory] = useState<Category>(null);
  const [mode, setMode] = useState<Mode>(null);
  const [price, setPrice] = useState('');
  const [rentalUnit, setRentalUnit] = useState<RentalUnit>('day');
  const [unitModalVisible, setUnitModalVisible] = useState(false);
  const [description, setDescription] = useState('');
  const [hostel, setHostel] = useState<Hostel>(null);
  const [selectedHostels, setSelectedHostels] = useState<string[]>([]); // [] = Everyone

  // Image states
  const [initialImageUrl, setInitialImageUrl] = useState<string | null>(null);
  const [selectedImage, setSelectedImage] = useState<SelectedImage | null>(null);
  const [imageRemoved, setImageRemoved] = useState(false);

  const [errors, setErrors] = useState<FormErrors>({});
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isUploading, setIsUploading] = useState(false);

  // ─── Fetch Listing Details ──────────────────────────────────────────────────

  useEffect(() => {
    async function fetchListing() {
      if (!id) {
        Alert.alert('Error', 'Listing ID is missing.', [{ text: 'OK', onPress: () => router.back() }]);
        return;
      }

      try {
        setIsLoading(true);
        const { data, error } = await supabase
          .from('listings')
          .select('*')
          .eq('id', id)
          .single();

        if (error || !data) {
          Alert.alert('Error', 'Could not find the listing.', [
            { text: 'OK', onPress: () => router.back() },
          ]);
          return;
        }

        if (user && data.user_id !== user.id) {
          Alert.alert('Unauthorized', 'You do not have permission to edit this listing.', [
            { text: 'OK', onPress: () => router.back() },
          ]);
          return;
        }

        setItemName(data.title || '');
        setCategory((data.category as Category) || null);
        
        let loadedMode: Mode = 'SELL';
        if (data.listing_type === 'rent') loadedMode = 'RENT';
        else if (data.listing_type === 'give') loadedMode = 'FREE';
        setMode(loadedMode);

        const loadedRentalUnit: RentalUnit = data.rental_unit === 'hour' ? 'hour' : 'day';
        setRentalUnit(loadedRentalUnit);

        setPrice(data.price != null ? String(data.price) : '');
        setDescription(data.description || '');
        setHostel((data.hostel as Hostel) || null);
        setSelectedHostels((data.visibility_hostels as string[]) || []);
        setInitialImageUrl(data.image_url || null);
      } catch (err) {
        console.error('[EditHave] Error loading listing:', err);
        Alert.alert('Error', 'Failed to load listing details.', [
          { text: 'OK', onPress: () => router.back() },
        ]);
      } finally {
        setIsLoading(false);
      }
    }

    fetchListing();
  }, [id, user]);

  // ─── Photo Actions ──────────────────────────────────────────────────────────

  const handleTakePhoto = async () => {
    try {
      const { status } = await ImagePicker.requestCameraPermissionsAsync();
      if (status !== 'granted') {
        Alert.alert(
          'Permission Needed',
          'Camera permission is required to capture an item photo.'
        );
        return;
      }

      const result = await ImagePicker.launchCameraAsync({
        mediaTypes: ['images'],
        allowsEditing: true,
        aspect: [4, 3],
        quality: 0.85,
      });

      if (!result.canceled && result.assets && result.assets.length > 0) {
        const asset = result.assets[0];
        setSelectedImage({
          uri: asset.uri,
          width: asset.width,
          mimeType: asset.mimeType || 'image/jpeg',
        });
        setImageRemoved(false);
      }
    } catch (err: any) {
      console.warn('[EditHave] Error taking photo:', err);
      Alert.alert('Camera Error', 'Could not open camera. Please try again.');
    }
  };

  const handlePickFromGallery = async () => {
    try {
      const { status } = await ImagePicker.requestMediaLibraryPermissionsAsync();
      if (status !== 'granted') {
        Alert.alert(
          'Permission Needed',
          'Permission to access your photo library is required to select an item image.'
        );
        return;
      }

      const result = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ['images'],
        allowsEditing: true,
        aspect: [4, 3],
        quality: 0.85,
      });

      if (!result.canceled && result.assets && result.assets.length > 0) {
        const asset = result.assets[0];
        setSelectedImage({
          uri: asset.uri,
          width: asset.width,
          mimeType: asset.mimeType || 'image/jpeg',
        });
        setImageRemoved(false);
      }
    } catch (err: any) {
      console.warn('[EditHave] Error selecting image from gallery:', err);
      Alert.alert('Gallery Error', 'Could not open photo library. Please try again.');
    }
  };

  const handleRemovePhoto = () => {
    setSelectedImage(null);
    setImageRemoved(true);
  };

  const handlePhotoActionSheet = () => {
    Alert.alert(
      'Item Photo',
      'Choose how you want to update the photo for this listing.',
      [
        { text: 'Take Photo', onPress: handleTakePhoto },
        { text: 'Choose from Gallery', onPress: handlePickFromGallery },
        { text: 'Cancel', style: 'cancel' },
      ]
    );
  };

  // Helper to delete an image from Supabase storage by full URL
  const deleteStorageImage = async (url: string) => {
    try {
      const marker = '/listing-images/';
      const idx = url.indexOf(marker);
      if (idx !== -1) {
        const path = decodeURIComponent(url.substring(idx + marker.length).split('?')[0]);
        await supabase.storage.from('listing-images').remove([path]);
      }
    } catch (storageErr) {
      console.warn('[EditHave] Storage delete cleanup error:', storageErr);
    }
  };

  // ─── Form Validation ────────────────────────────────────────────────────────

  const validate = (): boolean => {
    const newErrors: FormErrors = {};
    if (!itemName.trim()) newErrors.itemName = 'Item name is required.';
    if (!category) newErrors.category = 'Please select a category.';
    if (!mode) newErrors.mode = 'Please choose what you want to do with this item.';
    if ((mode === 'RENT' || mode === 'SELL') && !price.trim()) {
      newErrors.price =
        mode === 'RENT'
          ? 'Price per day is required for rental items.'
          : 'Selling price is required.';
    }
    if (price.trim() && isNaN(Number(price))) {
      newErrors.price = 'Price must be a valid number.';
    }
    if (!description.trim()) newErrors.description = 'Description is required.';
    if (!hostel) newErrors.hostel = 'Please select your hostel.';
    setErrors(newErrors);
    return Object.keys(newErrors).length === 0;
  };

  // ─── Form Submission ────────────────────────────────────────────────────────

  const handleSubmit = async () => {
    if (!validate()) return;

    if (!user?.id) {
      Alert.alert(
        'Authentication Required',
        'You must be signed in to edit this listing.',
        [{ text: 'OK' }]
      );
      return;
    }

    if (isSubmitting || isUploading) return;
    setIsSubmitting(true);

    let uploadedFilePath: string | null = null;
    let finalImageUrl: string | null = initialImageUrl;

    // 1. If a new photo was chosen, resize, compress, and upload it
    if (selectedImage) {
      try {
        setIsUploading(true);
        const uploaded = await uploadCompressedListingImage(user.id, selectedImage);
        uploadedFilePath = uploaded.filePath;
        finalImageUrl = uploaded.publicUrl;

        // Cleanup old image from storage if replaced
        if (initialImageUrl) {
          await deleteStorageImage(initialImageUrl);
        }
      } catch (uploadErr: any) {
        console.error('[EditHave] Supabase Storage upload error:', uploadErr);
        Alert.alert(
          'Photo Upload Failed',
          uploadErr instanceof Error
            ? `Could not upload the item photo (${uploadErr.message}). Please try again.`
            : 'An unexpected error occurred while uploading the photo.'
        );
        setIsSubmitting(false);
        setIsUploading(false);
        return;
      } finally {
        setIsUploading(false);
      }
    } else if (imageRemoved) {
      // User explicitly removed the image
      finalImageUrl = null;
      if (initialImageUrl) {
        await deleteStorageImage(initialImageUrl);
      }
    }

    // 2. Update listing in public.listings
    try {
      const listingType =
        mode === 'RENT' ? 'rent' : mode === 'SELL' ? 'sell' : 'give';
      const numericPrice =
        mode === 'FREE' || !price.trim() ? null : Number(price.trim());
      const rentalUnitValue = mode === 'RENT' ? rentalUnit : null;

      const { error } = await supabase
        .from('listings')
        .update({
          title: itemName.trim(),
          category: category as string,
          listing_type: listingType,
          price: numericPrice,
          rental_unit: rentalUnitValue,
          description: description.trim(),
          hostel: hostel as string,
          visibility: selectedHostels.length === 0 ? 'Everyone' : selectedHostels.join(', '),
          visibility_hostels: selectedHostels,
          image_url: finalImageUrl,
        })
        .eq('id', id)
        .eq('user_id', user.id);

      if (error) {
        console.error('[EditHave] Failed to update listing in Supabase:', error);

        // Rollback uploaded image if db update fails
        if (uploadedFilePath) {
          try {
            await supabase.storage.from('listing-images').remove([uploadedFilePath]);
          } catch (cleanupErr) {
            console.warn('[EditHave] Image cleanup error:', cleanupErr);
          }
        }

        Alert.alert(
          'Update Failed',
          error.message || 'Could not update your item. Please try again.'
        );
        return;
      }

      await refresh();

      Alert.alert(
        'Listing Updated! 🎉',
        'Your changes have been saved.',
        [
          {
            text: 'OK',
            onPress: () => router.back(),
          },
        ]
      );
    } catch (err: any) {
      console.error('[EditHave] Unexpected error during listing update:', err);
      Alert.alert(
        'Update Error',
        err instanceof Error
          ? err.message
          : 'An unexpected error occurred while updating your item.'
      );
    } finally {
      setIsSubmitting(false);
    }
  };

  const clearError = (field: keyof FormErrors) => {
    if (errors[field]) setErrors((prev) => ({ ...prev, [field]: undefined }));
  };

  if (isLoading) {
    return (
      <SafeAreaView style={styles.loadingScreen}>
        <Stack.Screen
          options={{
            title: 'Edit Listing',
            headerBackTitle: 'Back',
            headerTitleStyle: { fontSize: 16, fontWeight: '700' },
          }}
        />
        <ActivityIndicator size="large" color={Colors.light.primary} />
        <Text style={styles.loadingText}>Loading listing details...</Text>
      </SafeAreaView>
    );
  }

  const currentPreviewUri = selectedImage ? selectedImage.uri : (!imageRemoved && initialImageUrl) ? initialImageUrl : null;

  return (
    <SafeAreaView style={styles.screen}>
      <Stack.Screen
        options={{
          title: 'Edit Listing',
          headerBackTitle: 'Back',
          headerTitleStyle: { fontSize: 16, fontWeight: '700' },
        }}
      />
      <KeyboardAvoidingView
        style={{ flex: 1 }}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        keyboardVerticalOffset={Platform.OS === 'ios' ? 88 : 0}
      >
        <ScrollView
          style={styles.scroll}
          contentContainerStyle={styles.scrollContent}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
        >
          {/* Item Details */}
          <SectionHeader title="Item Details" />
          <View style={styles.fieldGroup}>
            <FieldLabel text="Item Name" required />
            <TextInput
              style={[styles.textInput, errors.itemName && styles.inputError]}
              placeholder="e.g. Casio fx-991EX Calculator"
              placeholderTextColor="#94A3B8"
              value={itemName}
              onChangeText={(t) => {
                setItemName(t);
                clearError('itemName');
              }}
              returnKeyType="next"
              maxLength={80}
            />
            {errors.itemName && <ErrorText text={errors.itemName} />}
          </View>

          <View style={styles.fieldGroup}>
            <FieldLabel text="Category" required />
            <View style={styles.chipGrid}>
              {CATEGORIES.map((cat) => {
                const selected = category === cat;
                return (
                  <TouchableOpacity
                    key={cat}
                    style={[styles.chip, selected && styles.chipSelected]}
                    onPress={() => {
                      setCategory(cat);
                      clearError('category');
                    }}
                    activeOpacity={0.75}
                  >
                    <Text
                      style={[
                        styles.chipText,
                        selected && styles.chipTextSelected,
                      ]}
                    >
                      {cat}
                    </Text>
                  </TouchableOpacity>
                );
              })}
            </View>
            {errors.category && <ErrorText text={errors.category} />}
          </View>

          {/* Mode */}
          <SectionHeader title="What do you want to do?" />
          <View style={styles.fieldGroup}>
            <View style={styles.modeRow}>
              <ModeCard
                icon="repeat-outline"
                label="Rent"
                sublabel="Lend temporarily"
                selected={mode === 'RENT'}
                onPress={() => {
                  setMode('RENT');
                  clearError('mode');
                  clearError('price');
                }}
              />
              <ModeCard
                icon="pricetag-outline"
                label="Sell"
                sublabel="Transfer ownership"
                selected={mode === 'SELL'}
                onPress={() => {
                  setMode('SELL');
                  clearError('mode');
                  clearError('price');
                }}
              />
              <ModeCard
                icon="gift-outline"
                label="Give Away"
                sublabel="It's free!"
                selected={mode === 'FREE'}
                onPress={() => {
                  setMode('FREE');
                  setPrice('');
                  clearError('mode');
                  clearError('price');
                }}
              />
            </View>
            {errors.mode && <ErrorText text={errors.mode} />}
          </View>

          {mode !== null && mode !== 'FREE' && (
            <View style={styles.fieldGroup}>
              <FieldLabel
                text={mode === 'RENT' ? 'Rental Price' : 'Selling Price'}
                required
              />
              <View style={[styles.priceRow, errors.price && styles.inputError]}>
                <Text style={styles.currencySymbol}>₹</Text>
                <TextInput
                  style={styles.priceInput}
                  placeholder="0"
                  placeholderTextColor="#94A3B8"
                  keyboardType="numeric"
                  value={price}
                  onChangeText={(t) => {
                    setPrice(t);
                    clearError('price');
                  }}
                  returnKeyType="next"
                  maxLength={6}
                />
                {mode === 'RENT' && (
                  <View style={styles.rentalUnitContainer}>
                    <Text style={styles.perLabel}>per</Text>
                    <TouchableOpacity
                      style={styles.rentalUnitDropdown}
                      onPress={() => setUnitModalVisible(true)}
                      activeOpacity={0.7}
                      accessibilityRole="button"
                      accessibilityLabel="Select rental pricing unit"
                    >
                      <Text style={styles.rentalUnitText}>
                        {rentalUnit === 'hour' ? 'Hour' : 'Day'}
                      </Text>
                      <Text style={styles.rentalUnitArrow}>▼</Text>
                    </TouchableOpacity>
                  </View>
                )}
              </View>
              {errors.price && <ErrorText text={errors.price} />}
            </View>
          )}

          {/* Description */}
          <SectionHeader title="More Details" />
          <View style={styles.fieldGroup}>
            <FieldLabel text="Description" required />
            <TextInput
              style={[
                styles.textInput,
                styles.textArea,
                errors.description && styles.inputError,
              ]}
              placeholder="Describe the item — condition, size, any extra details..."
              placeholderTextColor="#94A3B8"
              value={description}
              onChangeText={(t) => {
                setDescription(t);
                clearError('description');
              }}
              multiline
              numberOfLines={4}
              textAlignVertical="top"
              maxLength={400}
            />
            <Text style={styles.charCount}>{description.length}/400</Text>
            {errors.description && <ErrorText text={errors.description} />}
          </View>

          {/* Location & Visibility */}
          <SectionHeader title="Location" />
          <View style={styles.fieldGroup}>
            <FieldLabel text="Your Hostel" required />
            <View style={styles.chipGrid}>
              {NIT_HOSTELS.map((h) => {
                const selected = hostel === h;
                return (
                  <TouchableOpacity
                    key={h}
                    style={[styles.chip, selected && styles.chipSelected]}
                    onPress={() => {
                      setHostel(h);
                      clearError('hostel');
                    }}
                    activeOpacity={0.75}
                  >
                    <Text
                      style={[
                        styles.chipText,
                        selected && styles.chipTextSelected,
                      ]}
                    >
                      {h}
                    </Text>
                  </TouchableOpacity>
                );
              })}
            </View>
            {errors.hostel && <ErrorText text={errors.hostel} />}
          </View>

          <View style={styles.fieldGroup}>
            <FieldLabel text="Visible to" required />
            <Text style={{ fontSize: 12, color: '#64748B', marginBottom: 10 }}>
              {selectedHostels.length === 0
                ? 'Visible to everyone on campus'
                : `Restricted to ${selectedHostels.length} hostel${selectedHostels.length > 1 ? 's' : ''}`}
            </Text>
            <View style={styles.chipGrid}>
              <TouchableOpacity
                key="Everyone"
                style={[styles.chip, selectedHostels.length === 0 && styles.chipSelected]}
                onPress={() => setSelectedHostels([])}
                activeOpacity={0.75}
              >
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 5 }}>
                  <Ionicons
                    name="globe-outline"
                    size={13}
                    color={selectedHostels.length === 0 ? Colors.light.primary : '#475569'}
                  />
                  <Text style={[styles.chipText, selectedHostels.length === 0 && styles.chipTextSelected]}>
                    Everyone
                  </Text>
                </View>
              </TouchableOpacity>
              {NIT_HOSTELS.map((h) => {
                const isSelected = selectedHostels.includes(h);
                return (
                  <TouchableOpacity
                    key={h}
                    style={[styles.chip, isSelected && styles.chipSelected]}
                    onPress={() => {
                      if (isSelected) {
                        setSelectedHostels((prev) => prev.filter((item) => item !== h));
                      } else {
                        setSelectedHostels((prev) => [...prev, h]);
                      }
                    }}
                    activeOpacity={0.75}
                  >
                    <Text style={[styles.chipText, isSelected && styles.chipTextSelected]}>
                      {isSelected ? `✓ ${h}` : h}
                    </Text>
                  </TouchableOpacity>
                );
              })}
            </View>
          </View>

          {/* Photo Section */}
          <SectionHeader title="Photo (Optional)" />
          <View style={styles.fieldGroup}>
            {currentPreviewUri ? (
              <View style={styles.previewContainer}>
                <Image
                  source={{ uri: currentPreviewUri }}
                  style={styles.previewImage}
                  contentFit="cover"
                />
                <View style={styles.previewActions}>
                  <TouchableOpacity
                    style={styles.previewActionBtn}
                    onPress={handlePhotoActionSheet}
                    activeOpacity={0.75}
                  >
                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                      <Ionicons name="refresh-outline" size={15} color="#334155" />
                      <Text style={styles.previewActionText}>Change Photo</Text>
                    </View>
                  </TouchableOpacity>
                  <TouchableOpacity
                    style={[styles.previewActionBtn, styles.previewDeleteBtn]}
                    onPress={handleRemovePhoto}
                    activeOpacity={0.75}
                  >
                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                      <Ionicons name="trash-outline" size={15} color="#DC2626" />
                      <Text style={styles.previewDeleteText}>Remove</Text>
                    </View>
                  </TouchableOpacity>
                </View>
              </View>
            ) : (
              <View style={styles.photoActionRow}>
                <TouchableOpacity
                  style={styles.photoActionButton}
                  onPress={handleTakePhoto}
                  activeOpacity={0.75}
                >
                  <Ionicons
                    name="camera-outline"
                    size={26}
                    color={Colors.light.primary}
                    style={styles.photoActionIcon}
                  />
                  <Text style={styles.photoActionTitle}>Take Photo</Text>
                  <Text style={styles.photoActionSub}>Use camera</Text>
                </TouchableOpacity>

                <TouchableOpacity
                  style={styles.photoActionButton}
                  onPress={handlePickFromGallery}
                  activeOpacity={0.75}
                >
                  <Ionicons
                    name="images-outline"
                    size={26}
                    color={Colors.light.primary}
                    style={styles.photoActionIcon}
                  />
                  <Text style={styles.photoActionTitle}>Choose Gallery</Text>
                  <Text style={styles.photoActionSub}>Select existing</Text>
                </TouchableOpacity>
              </View>
            )}
          </View>

          {/* Save Button */}
          <TouchableOpacity
            style={[
              styles.submitButton,
              (isSubmitting || isUploading) && styles.buttonDisabled,
            ]}
            onPress={handleSubmit}
            disabled={isSubmitting || isUploading}
            activeOpacity={0.85}
          >
            {isUploading ? (
              <View style={styles.buttonContent}>
                <ActivityIndicator color="#FFFFFF" size="small" />
                <Text style={styles.submitButtonText}>Uploading Photo...</Text>
              </View>
            ) : isSubmitting ? (
              <View style={styles.buttonContent}>
                <ActivityIndicator color="#FFFFFF" size="small" />
                <Text style={styles.submitButtonText}>Saving Changes...</Text>
              </View>
            ) : (
              <View style={styles.buttonContent}>
                <Ionicons name="save-outline" size={18} color="#FFFFFF" />
                <Text style={styles.submitButtonText}>Save Changes</Text>
              </View>
            )}
          </TouchableOpacity>
          <View style={{ height: 32 }} />
        </ScrollView>
      </KeyboardAvoidingView>

      {/* Rental Unit Dropdown Modal */}
      <Modal
        visible={unitModalVisible}
        transparent
        animationType="fade"
        onRequestClose={() => setUnitModalVisible(false)}
      >
        <TouchableOpacity
          style={styles.unitModalOverlay}
          activeOpacity={1}
          onPress={() => setUnitModalVisible(false)}
        >
          <View style={styles.unitModalContent}>
            <View style={styles.unitModalHeader}>
              <Text style={styles.unitModalTitle}>Rental Pricing Unit</Text>
              <Text style={styles.unitModalSubtitle}>Charge borrowers per day or per hour</Text>
            </View>

            <TouchableOpacity
              style={[
                styles.unitModalOption,
                rentalUnit === 'day' && styles.unitModalOptionActive,
              ]}
              onPress={() => {
                setRentalUnit('day');
                setUnitModalVisible(false);
              }}
              activeOpacity={0.7}
            >
              <View style={styles.unitModalOptionTextCol}>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                  <Ionicons
                    name="calendar-outline"
                    size={16}
                    color={rentalUnit === 'day' ? Colors.light.primary : '#0F172A'}
                  />
                  <Text
                    style={[
                      styles.unitModalOptionTitle,
                      rentalUnit === 'day' && styles.unitModalOptionTitleActive,
                    ]}
                  >
                    Day
                  </Text>
                </View>
                <Text style={styles.unitModalOptionDesc}>
                  Standard daily rental (default)
                </Text>
              </View>
              {rentalUnit === 'day' && (
                <Ionicons name="checkmark" size={18} color={Colors.light.primary} />
              )}
            </TouchableOpacity>

            <TouchableOpacity
              style={[
                styles.unitModalOption,
                rentalUnit === 'hour' && styles.unitModalOptionActive,
              ]}
              onPress={() => {
                setRentalUnit('hour');
                setUnitModalVisible(false);
              }}
              activeOpacity={0.7}
            >
              <View style={styles.unitModalOptionTextCol}>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                  <Ionicons
                    name="time-outline"
                    size={16}
                    color={rentalUnit === 'hour' ? Colors.light.primary : '#0F172A'}
                  />
                  <Text
                    style={[
                      styles.unitModalOptionTitle,
                      rentalUnit === 'hour' && styles.unitModalOptionTitleActive,
                    ]}
                  >
                    Hour
                  </Text>
                </View>
                <Text style={styles.unitModalOptionDesc}>
                  Hourly rental for calculators, gear, cycles
                </Text>
              </View>
              {rentalUnit === 'hour' && (
                <Ionicons name="checkmark" size={18} color={Colors.light.primary} />
              )}
            </TouchableOpacity>

            <TouchableOpacity
              style={styles.unitModalCancelButton}
              onPress={() => setUnitModalVisible(false)}
              activeOpacity={0.8}
            >
              <Text style={styles.unitModalCancelText}>Cancel</Text>
            </TouchableOpacity>
          </View>
        </TouchableOpacity>
      </Modal>
    </SafeAreaView>
  );
}

function SectionHeader({ title }: { title: string }) {
  return (
    <View style={styles.sectionHeader}>
      <Text style={styles.sectionHeaderText}>{title}</Text>
    </View>
  );
}

function FieldLabel({ text, required }: { text: string; required?: boolean }) {
  return (
    <Text style={styles.fieldLabel}>
      {text}
      {required && <Text style={styles.requiredStar}> *</Text>}
    </Text>
  );
}

function ErrorText({ text }: { text: string }) {
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4, marginTop: 4 }}>
      <Ionicons name="alert-circle-outline" size={14} color="#DC2626" />
      <Text style={[styles.errorText, { marginTop: 0 }]}>{text}</Text>
    </View>
  );
}

function ModeCard({
  icon,
  label,
  sublabel,
  selected,
  onPress,
}: {
  icon: IoniconsIconName;
  label: string;
  sublabel: string;
  selected: boolean;
  onPress: () => void;
}) {
  return (
    <TouchableOpacity
      style={[styles.modeCard, selected && styles.modeCardSelected]}
      onPress={onPress}
      activeOpacity={0.75}
    >
      <Ionicons
        name={icon}
        size={22}
        color={selected ? Colors.light.primary : '#475569'}
        style={styles.modeCardIcon}
      />
      <Text
        style={[styles.modeCardLabel, selected && styles.modeCardLabelSelected]}
      >
        {label}
      </Text>
      <Text
        style={[
          styles.modeCardSublabel,
          selected && styles.modeCardSublabelSelected,
        ]}
      >
        {sublabel}
      </Text>
      {selected && (
        <View style={styles.modeCardCheck}>
          <Ionicons name="checkmark" size={11} color="#FFFFFF" />
        </View>
      )}
    </TouchableOpacity>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: '#F1F5F9' },
  loadingScreen: {
    flex: 1,
    backgroundColor: '#F1F5F9',
    justifyContent: 'center',
    alignItems: 'center',
    gap: 12,
  },
  loadingText: {
    fontSize: 14,
    color: '#64748B',
    fontWeight: '600',
  },
  scroll: { flex: 1 },
  scrollContent: { paddingBottom: 16 },
  sectionHeader: {
    backgroundColor: '#F1F5F9',
    paddingHorizontal: Spacing.md,
    paddingTop: 20,
    paddingBottom: 8,
  },
  sectionHeaderText: {
    fontSize: 11,
    fontWeight: '800',
    color: '#64748B',
    letterSpacing: 1,
    textTransform: 'uppercase',
  },
  fieldGroup: {
    backgroundColor: '#FFFFFF',
    paddingHorizontal: Spacing.md,
    paddingVertical: Spacing.md,
    borderBottomWidth: 1,
    borderBottomColor: '#F1F5F9',
  },
  fieldLabel: {
    fontSize: 13,
    fontWeight: '600',
    color: '#0F172A',
    marginBottom: 10,
  },
  requiredStar: { color: Colors.light.error },
  textInput: {
    borderWidth: 1.5,
    borderColor: '#E2E8F0',
    borderRadius: BorderRadius.md,
    paddingHorizontal: 14,
    paddingVertical: 12,
    fontSize: 15,
    color: '#0F172A',
    backgroundColor: '#FAFAFA',
  },
  textArea: { minHeight: 100, paddingTop: 12 },
  inputError: {
    borderColor: Colors.light.error,
    backgroundColor: '#FFF5F5',
  },
  charCount: {
    fontSize: 11,
    color: '#94A3B8',
    textAlign: 'right',
    marginTop: 4,
  },
  chipGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  chip: {
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: BorderRadius.full,
    borderWidth: 1.5,
    borderColor: '#E2E8F0',
    backgroundColor: '#F8FAFC',
  },
  chipSelected: {
    backgroundColor: Colors.light.primary,
    borderColor: Colors.light.primary,
  },
  chipText: { fontSize: 13, fontWeight: '500', color: '#475569' },
  chipTextSelected: { color: '#FFFFFF', fontWeight: '700' },
  modeRow: { flexDirection: 'row', gap: 10 },
  modeCard: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 16,
    paddingHorizontal: 8,
    borderRadius: BorderRadius.lg,
    borderWidth: 1.5,
    borderColor: '#E2E8F0',
    backgroundColor: '#F8FAFC',
    position: 'relative',
    minHeight: 100,
  },
  modeCardSelected: {
    borderColor: Colors.light.primary,
    backgroundColor: '#EFF6FF',
  },
  modeCardIcon: { fontSize: 24, marginBottom: 6 },
  modeCardLabel: {
    fontSize: 13,
    fontWeight: '700',
    color: '#475569',
    marginBottom: 2,
  },
  modeCardLabelSelected: { color: Colors.light.primary },
  modeCardSublabel: { fontSize: 10, color: '#94A3B8', textAlign: 'center' },
  modeCardSublabelSelected: { color: '#3B82F6' },
  modeCardCheck: {
    position: 'absolute',
    top: 6,
    right: 8,
    width: 18,
    height: 18,
    borderRadius: 9,
    backgroundColor: Colors.light.primary,
    alignItems: 'center',
    justifyContent: 'center',
  },
  modeCardCheckText: { fontSize: 10, fontWeight: '800', color: '#FFFFFF' },
  priceRow: {
    flexDirection: 'row',
    alignItems: 'center',
    borderWidth: 1.5,
    borderColor: '#E2E8F0',
    borderRadius: BorderRadius.md,
    backgroundColor: '#FAFAFA',
    paddingHorizontal: 14,
  },
  currencySymbol: {
    fontSize: 16,
    fontWeight: '700',
    color: '#475569',
    marginRight: 6,
  },
  priceInput: {
    flex: 1,
    fontSize: 18,
    fontWeight: '700',
    color: '#0F172A',
    paddingVertical: 12,
  },
  rentalUnitContainer: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingLeft: 4,
  },
  perLabel: {
    fontSize: 13,
    color: '#64748B',
    fontWeight: '600',
  },
  rentalUnitDropdown: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: '#F1F5F9',
    borderWidth: 1,
    borderColor: '#CBD5E1',
    borderRadius: BorderRadius.sm,
    paddingHorizontal: 10,
    paddingVertical: 6,
  },
  rentalUnitText: {
    fontSize: 13,
    fontWeight: '700',
    color: '#0F172A',
  },
  rentalUnitArrow: {
    fontSize: 9,
    color: '#64748B',
  },
  unitModalOverlay: {
    flex: 1,
    backgroundColor: 'rgba(15, 23, 42, 0.5)',
    justifyContent: 'center',
    alignItems: 'center',
    padding: Spacing.lg,
  },
  unitModalContent: {
    backgroundColor: '#FFFFFF',
    borderRadius: BorderRadius.xl,
    padding: Spacing.lg,
    width: '100%',
    maxWidth: 340,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 8 },
    shadowOpacity: 0.15,
    shadowRadius: 16,
    elevation: 8,
  },
  unitModalHeader: {
    marginBottom: 16,
  },
  unitModalTitle: {
    fontSize: 17,
    fontWeight: '700',
    color: '#0F172A',
    marginBottom: 3,
  },
  unitModalSubtitle: {
    fontSize: 12,
    color: '#64748B',
  },
  unitModalOption: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 12,
    paddingHorizontal: 14,
    borderRadius: BorderRadius.md,
    borderWidth: 1.5,
    borderColor: '#E2E8F0',
    backgroundColor: '#F8FAFC',
    marginBottom: 10,
  },
  unitModalOptionActive: {
    borderColor: Colors.light.primary,
    backgroundColor: '#EFF6FF',
  },
  unitModalOptionTextCol: {
    flex: 1,
  },
  unitModalOptionTitle: {
    fontSize: 15,
    fontWeight: '700',
    color: '#1E293B',
    marginBottom: 2,
  },
  unitModalOptionTitleActive: {
    color: Colors.light.primary,
  },
  unitModalOptionDesc: {
    fontSize: 11,
    color: '#64748B',
  },
  unitModalCheckmark: {
    fontSize: 16,
    fontWeight: '800',
    color: Colors.light.primary,
    marginLeft: 8,
  },
  unitModalCancelButton: {
    marginTop: 4,
    paddingVertical: 12,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: BorderRadius.md,
    backgroundColor: '#F1F5F9',
  },
  unitModalCancelText: {
    fontSize: 14,
    fontWeight: '600',
    color: '#475569',
  },

  // Photo Action Buttons
  photoActionRow: {
    flexDirection: 'row',
    gap: 12,
  },
  photoActionButton: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 20,
    paddingHorizontal: 12,
    borderRadius: BorderRadius.lg,
    borderWidth: 1.5,
    borderColor: '#CBD5E1',
    borderStyle: 'dashed',
    backgroundColor: '#F8FAFC',
  },
  photoActionIcon: {
    fontSize: 28,
    marginBottom: 6,
  },
  photoActionTitle: {
    fontSize: 14,
    fontWeight: '700',
    color: '#334155',
    marginBottom: 2,
  },
  photoActionSub: {
    fontSize: 11,
    color: '#94A3B8',
    textAlign: 'center',
  },

  // Photo Preview
  previewContainer: {
    borderRadius: BorderRadius.lg,
    overflow: 'hidden',
    backgroundColor: '#F8FAFC',
    borderWidth: 1.5,
    borderColor: '#E2E8F0',
  },
  previewImage: {
    width: '100%',
    height: 220,
    backgroundColor: '#E2E8F0',
  },
  previewActions: {
    flexDirection: 'row',
    padding: 12,
    gap: 10,
    backgroundColor: '#FFFFFF',
    borderTopWidth: 1,
    borderTopColor: '#F1F5F9',
  },
  previewActionBtn: {
    flex: 1,
    paddingVertical: 10,
    borderRadius: BorderRadius.md,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#F1F5F9',
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  previewActionText: {
    fontSize: 13,
    fontWeight: '700',
    color: '#334155',
  },
  previewDeleteBtn: {
    backgroundColor: '#FEF2F2',
    borderColor: '#FECACA',
  },
  previewDeleteText: {
    fontSize: 13,
    fontWeight: '700',
    color: '#DC2626',
  },

  errorText: {
    fontSize: 12,
    color: Colors.light.error,
    marginTop: 6,
    fontWeight: '500',
  },
  submitButton: {
    marginHorizontal: Spacing.md,
    marginTop: 24,
    backgroundColor: Colors.light.primary,
    paddingVertical: 16,
    borderRadius: BorderRadius.md,
    alignItems: 'center',
    justifyContent: 'center',
    shadowColor: Colors.light.primary,
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.35,
    shadowRadius: 10,
    elevation: 5,
  },
  submitButtonText: {
    fontSize: 16,
    fontWeight: '800',
    color: '#FFFFFF',
    letterSpacing: 0.3,
  },
  buttonDisabled: { opacity: 0.65 },
  buttonContent: { flexDirection: 'row', alignItems: 'center', gap: 8 },
});
