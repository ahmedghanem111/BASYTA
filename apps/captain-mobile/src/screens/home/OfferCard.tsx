import { SupportedLocale, translate } from '@basyta/localization';
import { ServiceType } from '@basyta/shared-types';
import React from 'react';
import { PixelRatio, StyleSheet, Text, View } from 'react-native';
import { BadgeTone, PrimaryButton, SecondaryButton, StatusBadge } from '../../components/ui';
import { resolveHeaderLayout } from '../../components/ui/BasytaHeader';
import { CaptainOrderOfferDto, ServicePointDestinationDto } from '../../orders/captainOrdersApi';
import { captainFont, captainTheme } from '../../theme/theme';
import {
  ActiveOfferAction,
  computeOfferRemainingSeconds,
  COUNTDOWN_URGENT_SECONDS,
  formatCountdownForBidiDisplay,
  formatFareDisplay,
  formatOfferOrderNumber,
  formatPickupCoordinates,
  resolveDeliveryPayerLabel,
  resolveDestinationLabel,
} from './captainHomeHelpers';

export interface OfferCardProps {
  offer: CaptainOrderOfferDto;
  locale: SupportedLocale;
  nowMs: number;
  destinationsById: Record<string, ServicePointDestinationDto>;
  activeAction: ActiveOfferAction | null;
  isFinanciallyRestricted: boolean;
  onAccept: (offer: CaptainOrderOfferDto) => void;
  onDecline: (offer: CaptainOrderOfferDto) => void;
}

export function resolveOfferCardVisualMeta(orderType: ServiceType): {
  accentColor: string;
  badgeTone: BadgeTone;
  serviceLabelKey: 'services.ride' | 'services.delivery';
} {
  if (orderType === ServiceType.DELIVERY) {
    return {
      accentColor: captainTheme.colors.orange,
      badgeTone: 'orange',
      serviceLabelKey: 'services.delivery',
    };
  }
  return {
    accentColor: captainTheme.colors.turquoise,
    badgeTone: 'turquoise',
    serviceLabelKey: 'services.ride',
  };
}

export function resolveOfferActionsLayout(
  fontScale: number = typeof PixelRatio?.getFontScale === 'function'
    ? PixelRatio.getFontScale()
    : 1,
): { flexBasis: number; stackVertically: boolean } {
  const stackVertically = Number.isFinite(fontScale) && fontScale >= 1.5;
  return {
    flexBasis: stackVertically ? 220 : 132,
    stackVertically,
  };
}

export const OfferCard: React.FC<OfferCardProps> = ({
  offer,
  locale,
  nowMs,
  destinationsById,
  activeAction,
  isFinanciallyRestricted,
  onAccept,
  onDecline,
}) => {
  const layout = resolveHeaderLayout(locale);
  const actionsLayout = resolveOfferActionsLayout();
  const textDirectionStyle = {
    textAlign: layout.textAlign,
    writingDirection: layout.writingDirection,
  };
  const visual = resolveOfferCardVisualMeta(offer.orderType);

  const remainingSeconds = computeOfferRemainingSeconds(offer.expiresAt, nowMs);
  const isExpired = remainingSeconds <= 0;
  const isUrgent = remainingSeconds > 0 && remainingSeconds <= COUNTDOWN_URGENT_SECONDS;

  const isAnyActionBusy = activeAction !== null;
  const isAcceptingThis =
    activeAction?.offerId === offer.offerId && activeAction.kind === 'accept';
  const isDecliningThis =
    activeAction?.offerId === offer.offerId && activeAction.kind === 'decline';

  const acceptDisabled = isExpired || isAnyActionBusy || isFinanciallyRestricted;
  const declineDisabled = isExpired || isAnyActionBusy;

  const destination = resolveDestinationLabel(offer.destinationPointId, destinationsById, locale);
  const pickupText = formatPickupCoordinates(offer.pickupLat, offer.pickupLng, locale);
  const orderNumberText = formatOfferOrderNumber(offer.orderNumber, offer.orderId);
  const fareText = formatFareDisplay(offer.fareAmount, offer.currency, locale);
  const payerLabel =
    offer.orderType === ServiceType.DELIVERY
      ? resolveDeliveryPayerLabel(offer.payer, locale)
      : null;

  const countdownLabel = isExpired
    ? translate(locale, 'captainApp.offers.expired')
    : `${translate(locale, 'captainApp.offers.expiresIn')} ${formatCountdownForBidiDisplay(remainingSeconds)}`;
  const countdownTone: BadgeTone = isExpired || isUrgent ? 'coral' : 'golden';

  return (
    <View
      testID={`offer-card-${offer.offerId}`}
      style={[offerCardStyles.card, { borderColor: visual.accentColor }]}
    >
      <View style={[offerCardStyles.accentBar, { backgroundColor: visual.accentColor }]} />

      <View style={offerCardStyles.body}>
        <View style={[offerCardStyles.headerRow, { flexDirection: layout.flexDirection }]}>
          <StatusBadge
            label={translate(locale, visual.serviceLabelKey)}
            tone={visual.badgeTone}
          />
          <StatusBadge label={countdownLabel} tone={countdownTone} />
        </View>

        <View style={offerCardStyles.detailBlock}>
          <Text style={[offerCardStyles.metaLabel, textDirectionStyle]}>
            {translate(locale, 'captainApp.offers.orderNumber')}
          </Text>
          <Text
            testID={`offer-order-number-${offer.offerId}`}
            numberOfLines={1}
            adjustsFontSizeToFit
            minimumFontScale={0.78}
            ellipsizeMode="middle"
            style={[offerCardStyles.orderNumberValue, offerCardStyles.tabularText, textDirectionStyle]}
          >
            {orderNumberText}
          </Text>
        </View>

        <View style={[offerCardStyles.metaRow, { flexDirection: layout.flexDirection }]}>
          <Text style={[offerCardStyles.metaLabel, textDirectionStyle]}>
            {translate(locale, 'captainApp.offers.fareLabel')}
          </Text>
          <Text style={[offerCardStyles.fareValue, offerCardStyles.tabularText, textDirectionStyle]}>
            {fareText}
          </Text>
        </View>

        <View style={offerCardStyles.detailBlock}>
          <Text style={[offerCardStyles.metaLabel, textDirectionStyle]}>
            {translate(locale, 'captainApp.offers.destinationLabel')}
          </Text>
          <Text style={[offerCardStyles.detailPrimary, textDirectionStyle]}>
            {destination.label}
          </Text>
        </View>

        <View style={offerCardStyles.detailBlock}>
          <Text style={[offerCardStyles.metaLabel, textDirectionStyle]}>
            {translate(locale, 'captainApp.offers.pickupLabel')}
          </Text>
          <Text style={[offerCardStyles.detailSecondary, textDirectionStyle]}>
            {pickupText}
          </Text>
        </View>

        {offer.orderType === ServiceType.DELIVERY && payerLabel ? (
          <View style={[offerCardStyles.metaRow, { flexDirection: layout.flexDirection }]}>
            <Text style={[offerCardStyles.metaLabel, textDirectionStyle]}>
              {translate(locale, 'captainApp.offers.deliveryPayerLabel')}
            </Text>
            <StatusBadge label={payerLabel} tone="orange" />
          </View>
        ) : null}

        {offer.orderType === ServiceType.DELIVERY && offer.deliveryDescription ? (
          <View style={offerCardStyles.detailBlock}>
            <Text style={[offerCardStyles.metaLabel, textDirectionStyle]}>
              {translate(locale, 'captainApp.offers.deliveryDescriptionLabel')}
            </Text>
            <Text style={[offerCardStyles.detailSecondary, textDirectionStyle]}>
              {offer.deliveryDescription}
            </Text>
          </View>
        ) : null}

        <View
          testID={`offer-actions-row-${offer.offerId}`}
          style={[
            offerCardStyles.actionsRow,
            {
              flexDirection: actionsLayout.stackVertically ? 'column' : layout.flexDirection,
            },
          ]}
        >
          <View
            testID={`offer-action-accept-wrap-${offer.offerId}`}
            style={[
              offerCardStyles.actionItem,
              actionsLayout.stackVertically
                ? offerCardStyles.actionItemStacked
                : { flexBasis: actionsLayout.flexBasis },
            ]}
          >
            <PrimaryButton
              testID={`offer-accept-${offer.offerId}`}
              label={
                isAcceptingThis
                  ? translate(locale, 'captainApp.offers.accepting')
                  : translate(locale, 'captainApp.offers.accept')
              }
              tone={offer.orderType === ServiceType.RIDE ? 'turquoise' : 'green'}
              disabled={acceptDisabled}
              loading={isAcceptingThis}
              onPress={() => onAccept(offer)}
            />
          </View>
          <View
            testID={`offer-action-decline-wrap-${offer.offerId}`}
            style={[
              offerCardStyles.actionItem,
              actionsLayout.stackVertically
                ? offerCardStyles.actionItemStacked
                : { flexBasis: actionsLayout.flexBasis },
            ]}
          >
            <SecondaryButton
              testID={`offer-decline-${offer.offerId}`}
              label={
                isDecliningThis
                  ? translate(locale, 'captainApp.offers.declining')
                  : translate(locale, 'captainApp.offers.decline')
              }
              disabled={declineDisabled}
              loading={isDecliningThis}
              onPress={() => onDecline(offer)}
            />
          </View>
        </View>
      </View>
    </View>
  );
};

export const offerCardStyles = StyleSheet.create({
  card: {
    backgroundColor: captainTheme.colors.surface,
    borderWidth: 2,
    borderRadius: captainTheme.radius.lg,
    overflow: 'hidden',
  },
  accentBar: {
    height: 6,
    width: '100%',
  },
  body: {
    padding: captainTheme.spacing.md,
    gap: captainTheme.spacing.sm,
  },
  headerRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: captainTheme.spacing.xs,
  },
  metaRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: captainTheme.spacing.xs,
  },
  metaLabel: {
    flexShrink: 1,
    minWidth: 0,
    color: captainTheme.colors.textMuted,
    fontSize: 13,
    ...captainFont('semiBold'),
  },
  metaValue: {
    flexShrink: 1,
    minWidth: 0,
    color: captainTheme.colors.navy,
    fontSize: 14,
    ...captainFont('bold'),
  },
  orderNumberValue: {
    width: '100%',
    flexShrink: 1,
    minWidth: 0,
    color: captainTheme.colors.navy,
    fontSize: 14,
    ...captainFont('bold'),
  },
  fareValue: {
    flexShrink: 1,
    minWidth: 0,
    color: captainTheme.colors.navy,
    fontSize: 18,
    ...captainFont('extraBold'),
  },
  tabularText: {
    fontVariant: ['tabular-nums'],
  },
  detailBlock: {
    gap: 2,
  },
  detailPrimary: {
    flexShrink: 1,
    minWidth: 0,
    color: captainTheme.colors.navy,
    fontSize: 15,
    ...captainFont('bold'),
  },
  detailSecondary: {
    flexShrink: 1,
    minWidth: 0,
    color: captainTheme.colors.textSecondary,
    fontSize: 14,
    ...captainFont('regular'),
  },
  actionsRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'stretch',
    gap: captainTheme.spacing.sm,
    marginTop: captainTheme.spacing.xs,
  },
  actionItem: {
    flexGrow: 1,
    flexBasis: 132,
    minWidth: 0,
  },
  actionItemStacked: {
    flexGrow: 0,
    flexBasis: 'auto',
    width: '100%',
    minWidth: 0,
  },
});
