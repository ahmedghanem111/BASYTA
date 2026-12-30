import { translate } from '@basyta/localization';
import { normalizeEgyptianMobilePhone } from '@basyta/shared-types';
import { launchImageLibrary, Asset } from 'react-native-image-picker';
import React, { useMemo, useState } from 'react';
import { Image, StyleSheet, Text, View } from 'react-native';
import {
  ErrorBanner,
  PrimaryButton,
  SecondaryButton,
  StatusBadge,
  TextField,
} from '../../components/ui';
import {
  CaptainApiError,
  CaptainApplicationDocType,
  CaptainApplicationDto,
  submitCaptainApplication,
  uploadCaptainApplicationDocument,
} from '../../lib/apiClient';
import { useCaptainStore } from '../../store/useAppStore';
import { captainTheme } from '../../theme/theme';

interface Props {
  application: CaptainApplicationDto | null;
  phone: string | null;
  onUpdated: () => void;
}

const REQUIRED_DOC_TYPES: CaptainApplicationDocType[] = [
  'NATIONAL_ID_FRONT',
  'NATIONAL_ID_BACK',
  'PERSONAL_PHOTO',
];

type SelectedImages = Record<CaptainApplicationDocType, Asset | null>;

const EMPTY_IMAGES: SelectedImages = {
  NATIONAL_ID_FRONT: null,
  NATIONAL_ID_BACK: null,
  PERSONAL_PHOTO: null,
};

function applicationErrorMessage(error: unknown, locale: 'ar' | 'en'): string {
  const code = (error as CaptainApiError | undefined)?.code;
  if (code === 'NATIONAL_ID_ALREADY_IN_USE') {
    return translate(locale, 'captainApp.application.nationalIdInUse');
  }
  if (code === 'CAPTAIN_VERIFIED_PHONE_REQUIRED') {
    return translate(locale, 'captainApp.application.verifiedPhoneRequired');
  }
  if (code === 'INVALID_IMAGE_FILE') {
    return translate(locale, 'captainApp.application.invalidImage');
  }
  if (code === 'DOCUMENT_TOO_LARGE') {
    return translate(locale, 'captainApp.application.imageTooLarge');
  }
  return translate(locale, 'common.errorGeneric');
}

export const CaptainApplicationForm: React.FC<Props> = ({ application, phone, onUpdated }) => {
  const { locale } = useCaptainStore();
  const [fullName, setFullName] = useState(application?.fullName ?? '');
  const [nationalId, setNationalId] = useState('');
  const [vehicleType, setVehicleType] = useState<'MOTORCYCLE' | 'TRICYCLE'>(
    application?.vehicleType ?? 'MOTORCYCLE',
  );
  const [images, setImages] = useState<SelectedImages>(EMPTY_IMAGES);
  const [error, setError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  const existingDocs = useMemo(
    () => new Set(application?.documents.map((document) => document.docType) ?? []),
    [application],
  );
  const isPendingComplete =
    (application?.status === 'PENDING' || application?.status === 'UNDER_REVIEW') &&
    REQUIRED_DOC_TYPES.every((type) => existingDocs.has(type));

  const chooseImage = async (type: CaptainApplicationDocType) => {
    setError(null);
    const result = await launchImageLibrary({
      mediaType: 'photo',
      selectionLimit: 1,
      quality: 0.9,
    });
    if (result.didCancel) return;
    if (result.errorCode) {
      setError(translate(locale, 'captainApp.application.imagePickerError'));
      return;
    }
    const asset = result.assets?.[0];
    if (!asset?.uri || !asset.type?.startsWith('image/')) {
      setError(translate(locale, 'captainApp.application.invalidImage'));
      return;
    }
    setImages((current) => ({ ...current, [type]: asset }));
  };

  const uploadSelectedImages = async (selected: SelectedImages) => {
    for (const type of REQUIRED_DOC_TYPES) {
      const asset = selected[type];
      if (!asset) continue;
      await uploadCaptainApplicationDocument(type, {
        uri: asset.uri!,
        type: asset.type!,
        fileName: asset.fileName,
      });
    }
  };

  const handleSubmit = async () => {
    if (isSubmitting) return;
    if (!phone || !normalizeEgyptianMobilePhone(phone)) {
      setError(translate(locale, 'captainApp.application.verifiedPhoneRequired'));
      return;
    }
    if (fullName.trim().length < 2 || !/^[0-9]{14}$/.test(nationalId)) {
      setError(translate(locale, 'captainApp.application.requiredFields'));
      return;
    }
    if (REQUIRED_DOC_TYPES.some((type) => !images[type] && !existingDocs.has(type))) {
      setError(translate(locale, 'captainApp.application.requiredImages'));
      return;
    }

    setIsSubmitting(true);
    setError(null);
    try {
      await submitCaptainApplication({
        fullName: fullName.trim(),
        nationalId,
        vehicleType,
      });
      await uploadSelectedImages(images);
      setImages(EMPTY_IMAGES);
      onUpdated();
    } catch (submitError) {
      setError(applicationErrorMessage(submitError, locale));
    } finally {
      setIsSubmitting(false);
    }
  };

  const statusLabel =
    application?.status === 'REJECTED'
      ? translate(locale, 'captainApp.application.rejected')
      : translate(locale, 'captainApp.application.pending');
  const documentLabel = (type: CaptainApplicationDocType) => {
    switch (type) {
      case 'NATIONAL_ID_FRONT':
        return translate(locale, 'captainApp.application.frontImage');
      case 'NATIONAL_ID_BACK':
        return translate(locale, 'captainApp.application.backImage');
      case 'PERSONAL_PHOTO':
        return translate(locale, 'captainApp.application.personalPhoto');
    }
  };

  const renderImagePicker = (type: CaptainApplicationDocType) => {
    const selected = images[type];
    const uploaded = existingDocs.has(type);
    return (
      <View key={type} style={styles.imageField}>
        <SecondaryButton
          label={`${documentLabel(type)}${selected ? `: ${selected.fileName ?? ''}` : uploaded ? ' ✓' : ''}`}
          onPress={() => void chooseImage(type)}
          disabled={isSubmitting || application?.status === 'UNDER_REVIEW'}
        />
        {selected?.uri ? (
          <Image source={{ uri: selected.uri }} style={styles.preview} resizeMode="contain" />
        ) : null}
      </View>
    );
  };

  return (
    <View style={styles.container}>
      {isPendingComplete ? (
        <View style={styles.card}>
          <StatusBadge label={statusLabel} tone="golden" />
          <Text style={styles.heading}>
            {translate(locale, 'captainApp.application.submittedTitle')}
          </Text>
          <Text style={styles.body}>
            {translate(locale, 'captainApp.application.submittedHint')}
          </Text>
          <TextField
            label={translate(locale, 'captainApp.application.verifiedPhone')}
            value={phone ?? ''}
            editable={false}
          />
          {error ? <ErrorBanner message={error} /> : null}
          <View style={styles.imageButtons}>{REQUIRED_DOC_TYPES.map(renderImagePicker)}</View>
          {REQUIRED_DOC_TYPES.some((type) => images[type]) ? (
            <PrimaryButton
              label={translate(locale, 'captainApp.application.uploadReplacements')}
              loading={isSubmitting}
              disabled={isSubmitting}
              onPress={() => {
                void (async () => {
                  setIsSubmitting(true);
                  setError(null);
                  try {
                    await uploadSelectedImages(images);
                    setImages(EMPTY_IMAGES);
                    onUpdated();
                  } catch (uploadError) {
                    setError(applicationErrorMessage(uploadError, locale));
                  } finally {
                    setIsSubmitting(false);
                  }
                })();
              }}
            />
          ) : null}
        </View>
      ) : (
        <View style={styles.card}>
          {application?.status === 'REJECTED' ? (
            <View style={styles.rejected}>
              <StatusBadge label={statusLabel} tone="coral" />
              {application.rejectionReason ? (
                <Text style={styles.body}>{application.rejectionReason}</Text>
              ) : null}
            </View>
          ) : null}
          <Text style={styles.body}>{translate(locale, 'captainApp.application.intro')}</Text>
          {error ? <ErrorBanner message={error} /> : null}
          <TextField
            label={translate(locale, 'captainApp.application.verifiedPhone')}
            value={phone ?? ''}
            editable={false}
          />
          <TextField
            label={translate(locale, 'captainApp.application.fullName')}
            value={fullName}
            onChangeText={setFullName}
            maxLength={100}
            editable={!isSubmitting}
          />
          <TextField
            label={translate(locale, 'captainApp.application.nationalId')}
            value={nationalId}
            onChangeText={(text) => setNationalId(text.replace(/\D/g, '').slice(0, 14))}
            keyboardType="number-pad"
            maxLength={14}
            editable={!isSubmitting}
          />
          <Text style={styles.label}>
            {translate(locale, 'captainApp.application.vehicleType')}
          </Text>
          <View style={styles.vehicleButtons}>
            {(['MOTORCYCLE', 'TRICYCLE'] as const).map((value) => (
              <SecondaryButton
                key={value}
                label={translate(
                  locale,
                  value === 'MOTORCYCLE'
                    ? 'captainApp.profile.vehicleMotorcycle'
                    : 'captainApp.profile.vehicleTricycle',
                )}
                disabled={isSubmitting}
                onPress={() => setVehicleType(value)}
              />
            ))}
          </View>
          <View style={styles.imageButtons}>{REQUIRED_DOC_TYPES.map(renderImagePicker)}</View>
          <PrimaryButton
            label={translate(locale, 'captainApp.application.submit')}
            loading={isSubmitting}
            disabled={isSubmitting || !phone}
            onPress={() => void handleSubmit()}
          />
        </View>
      )}
    </View>
  );
};

const styles = StyleSheet.create({
  container: {
    gap: captainTheme.spacing.md,
  },
  card: {
    backgroundColor: captainTheme.colors.surface,
    borderWidth: 1,
    borderColor: captainTheme.colors.border,
    borderRadius: captainTheme.radius.lg,
    padding: captainTheme.spacing.lg,
    gap: captainTheme.spacing.md,
  },
  heading: {
    color: captainTheme.colors.navy,
    fontSize: 18,
    fontWeight: '800',
    fontFamily: 'Cairo',
  },
  body: {
    color: captainTheme.colors.textMuted,
    fontSize: 14,
    fontFamily: 'Cairo',
  },
  label: {
    color: captainTheme.colors.navy,
    fontSize: 14,
    fontWeight: '700',
    fontFamily: 'Cairo',
  },
  vehicleButtons: {
    flexDirection: 'row',
    gap: captainTheme.spacing.sm,
  },
  imageButtons: {
    gap: captainTheme.spacing.sm,
  },
  imageField: {
    gap: captainTheme.spacing.xs,
  },
  preview: {
    width: 140,
    height: 110,
    borderRadius: captainTheme.radius.md,
    backgroundColor: captainTheme.colors.background,
  },
  rejected: {
    gap: captainTheme.spacing.sm,
  },
});
