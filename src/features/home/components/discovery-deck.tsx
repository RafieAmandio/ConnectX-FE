import { Ionicons } from '@expo/vector-icons';
import { useQueryClient } from '@tanstack/react-query';
import * as Haptics from 'expo-haptics';
import { Image } from 'expo-image';
import * as Location from 'expo-location';
import { useRouter } from 'expo-router';
import React from 'react';
import {
  Linking,
  Pressable,
  RefreshControl,
  ScrollView,
  useWindowDimensions,
  View,
} from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import { PAYWALL_RESULT } from 'react-native-purchases-ui';
import Animated, {
  Extrapolation,
  interpolate,
  runOnJS,
  useAnimatedStyle,
  useSharedValue,
  withRepeat,
  withSpring,
  withTiming,
} from 'react-native-reanimated';
import Svg, { Circle } from 'react-native-svg';

import { useAuth } from '@features/auth';
import { chatDemoQueryKeys } from '@features/chat/hooks/use-chat-demo';
import { chatQueryKeys } from '@features/chat/hooks/use-mock-chat';
import { upsertDiscoveryMatchConversation } from '@features/chat/services/chat-sqlite-service';
import { matchesQueryKeys } from '@features/matches/hooks/use-matches';
import { upsertGeneratedMockMatch } from '@features/matches/services/generated-matches-storage';
import { useNotifications } from '@features/notifications';
import {
  ProfileCompletenessCard,
  UserSafetyButton,
  useMyProfile,
  useProfileCompleteness,
  useUpdateProfileLocation,
} from '@features/profile';
import { REVENUECAT_OFFERING_IDS, useRevenueCat } from '@features/revenuecat';
import { AppButton, AppCard, AppText, AppTopBar, showAlert } from '@shared/components';
import { useTranslation } from '@shared/localization';
import { ApiError } from '@shared/services/api';
import { Shadows } from '@shared/theme';
import { isExpoDevModeEnabled } from '@shared/utils/env';

import { getDiscoveryFilterSections } from '../config/discovery-filters';
import {
  countAppliedDiscoveryFilters,
  useDiscoveryCards,
  useDiscoveryFilterOptions,
  useRewindAction,
  useSwipeAction,
} from '../hooks/use-discovery';
import { useDiscoveryOnboardingRequiredHandler } from '../hooks/use-discovery-onboarding-required-handler';
import { useViewerContext } from '../hooks/use-viewer-context';
import {
  mockDiscoveryCardsResponse,
  mockDiscoveryCardsResponsesByMode,
} from '../mock/discovery.mock';
import { setAppliedDiscoveryMode } from '../services/applied-discovery-mode-store';
import {
  isRewindNotAvailableError,
  isRewindPremiumRequiredError,
  isPhotoRequiredError,
  isSuperLikePremiumRequiredError,
  isSuperLikeRequiresBoostError,
} from '../services/discovery-contract';
import {
  isDiscoveryCardsMockEnabled,
  isMergeMockDiscoveryCardsEnabled,
  switchActiveDiscoverySide,
} from '../services/discovery-service';
import { loadOnboardingDiscoveryPreference } from '../services/onboarding-discovery-preference';
import { toLargePhotoUrl } from '@shared/utils/photo-url';
import type {
  DiscoveryAppliedFilters,
  DiscoveryCard,
  DiscoveryCardBadge,
  DiscoveryCardCertification,
  DiscoveryCardEducation,
  DiscoveryCardExperience,
  DiscoveryCardsRequest,
  DiscoveryFilterField,
  DiscoveryFilterSection,
  DiscoveryGoalId,
  DiscoveryMode,
  DiscoveryProfileCard,
  DiscoveryStartupCard,
  DiscoveryStartupCompensation,
  DiscoveryStartupLink,
  DiscoveryStartupPremiumField,
  DiscoveryStartupTeamComposition,
  DiscoveryStartupTraction,
  DiscoverySwipeHistoryEntry,
  SwipeActionRequest,
  SwipeActionSuccessResponse,
} from '../types/discovery.types';
import { isDiscoveryProfileCard } from '../types/discovery.types';
import { DiscoveryFilterSheet } from './discovery-filter-sheet';
import { DiscoveryOnboardingRequiredSheet } from './discovery-onboarding-required-sheet';
import { MatchModal } from './match-modal';

type SwipeDirection = 'left' | 'right';
type SwipeActionIntent = SwipeActionRequest['action'];
type DeviceCoordinates = {
  latitude: number;
  longitude: number;
};
type MatchState = {
  card: DiscoveryCard;
  conversationId: string | null;
  matchId: string | null;
};
type TFunction = ReturnType<typeof useTranslation>;

const SWIPE_THRESHOLD = 120;
const PRELOAD_THRESHOLD = 3;
const DISCOVERY_PAGE_LIMIT = 10;
const DEFAULT_FILTER_MODE: DiscoveryMode = 'joining_startups';
const MOCK_MATCH_RANDOM_CHANCE = 0.35;
const FLOATING_ACTIONS_CONTENT_PADDING = 72;
const DISCOVERY_LOCATION_TIMEOUT_MS = 6000;
const MATCH_SCORE_RING_SIZE = 52;
const MATCH_SCORE_RING_STROKE_WIDTH = 3.5;
const DISCOVERY_CARD_DESCRIPTION_MAX_LENGTH = 160;

const GOAL_ID_BY_MODE: Record<DiscoveryMode, DiscoveryGoalId> = {
  finding_cofounder: 'goal_finding_cofounder',
  building_team: 'goal_building_team',
  explore_startups: 'goal_explore_startups',
  joining_startups: 'goal_joining_startups',
};

function isMergedMockCard(card: DiscoveryCard) {
  return card.__source === 'mock';
}

function getFallbackCards(mode: DiscoveryMode | null) {
  return (mockDiscoveryCardsResponsesByMode[mode ?? DEFAULT_FILTER_MODE] ?? mockDiscoveryCardsResponse).data.items;
}

function flattenUniqueCards(response?: { pages: { data: { items: DiscoveryCard[] } }[] }) {
  const seen = new Set<string>();

  return (
    response?.pages.flatMap((page) =>
      page.data.items.filter((item) => {
        if (seen.has(item.id)) {
          return false;
        }

        seen.add(item.id);
        return true;
      })
    ) ?? []
  );
}

function triggerSwipeHaptic(direction: SwipeDirection) {
  if (process.env.EXPO_OS === 'ios') {
    void Haptics.impactAsync(
      direction === 'right' ? Haptics.ImpactFeedbackStyle.Medium : Haptics.ImpactFeedbackStyle.Light
    );
  }
}

function getBadgeIcon(icon?: string): keyof typeof Ionicons.glyphMap {
  switch (icon) {
    case 'rocket':
      return 'rocket-outline';
    case 'sparkles':
      return 'sparkles-outline';
    case 'briefcase':
      return 'briefcase-outline';
    case 'people':
      return 'people-outline';
    case 'trending-up':
      return 'trending-up-outline';
    case 'construct':
      return 'construct-outline';
    case 'git-network':
      return 'git-network-outline';
    case 'analytics':
      return 'analytics-outline';
    case 'shield-checkmark':
      return 'shield-checkmark-outline';
    case 'linkedin':
      return 'logo-linkedin';
    case 'verified':
    case 'badge-check':
      return 'checkmark-circle-outline';
    case 'pro':
    case 'diamond':
      return 'diamond-outline';
    default:
      return 'star-outline';
  }
}

function formatDistanceKm(distanceKm: number) {
  const roundedDistance = Math.max(0, distanceKm);

  if (roundedDistance >= 10000) {
    return `${Number((roundedDistance / 1000).toFixed(1))}k km`;
  }

  if (roundedDistance >= 1000) {
    return `${Math.round(roundedDistance).toLocaleString('en-US')} km`;
  }

  if (roundedDistance >= 100) {
    return `${Math.round(roundedDistance)} km`;
  }

  return `${Number(roundedDistance.toFixed(1))} km`;
}

function getStartupIndustryLabels(industry?: DiscoveryStartupCard['industry']) {
  if (!industry) {
    return [];
  }

  const displayLabels = (industry.display || '')
    .split(/\s*\/\s*/)
    .map(normalizeIndustryLabel)
    .filter(Boolean);

  if (displayLabels.length) {
    return displayLabels;
  }

  return [industry.primary, industry.secondary]
    .map(normalizeIndustryLabel)
    .filter((label): label is string => Boolean(label));
}

function getStartupIndustryPreview(industry?: DiscoveryStartupCard['industry']) {
  const labels = getStartupIndustryLabels(industry);

  return labels.slice(0, 2).join(' / ');
}

function normalizeIndustryLabel(label?: string | null) {
  const trimmedLabel = label?.trim();

  if (!trimmedLabel) {
    return '';
  }

  if (!trimmedLabel.includes('_')) {
    return trimmedLabel;
  }

  const normalizedLabel = trimmedLabel.replace(/_/g, ' ').replace(/\s+/g, ' ');

  return normalizedLabel.charAt(0).toUpperCase() + normalizedLabel.slice(1);
}

function normalizeIndustryDisplay(label?: string | null) {
  return label
    ?.split(/\s*\/\s*/)
    .map(normalizeIndustryLabel)
    .filter(Boolean)
    .join(' / ');
}

function getBoundedMatchScore(score: number) {
  if (!Number.isFinite(score)) {
    return 0;
  }

  return Math.min(Math.max(Math.round(score), 0), 100);
}

function getMatchScoreColor(score: number) {
  if (score >= 90) {
    return '#31D47A';
  }

  if (score >= 75) {
    return '#FFCD38';
  }

  if (score >= 60) {
    return '#FF9A3E';
  }

  return '#F04438';
}

function truncateText(value: string, maxLength: number) {
  if (value.length <= maxLength) {
    return value;
  }

  const suffix = '...';
  const limit = Math.max(maxLength - suffix.length, 0);
  const truncated = value.slice(0, limit).trimEnd();
  const wordBoundaryIndex = truncated.lastIndexOf(' ');
  const nextValue =
    wordBoundaryIndex > Math.floor(limit * 0.65) ? truncated.slice(0, wordBoundaryIndex) : truncated;

  return `${nextValue}${suffix}`;
}

function normalizeExternalUrl(url: string) {
  const trimmedUrl = url.trim();

  if (/^https?:\/\//i.test(trimmedUrl)) {
    return trimmedUrl;
  }

  return `https://${trimmedUrl}`;
}

function openExternalUrl(url: string) {
  void Linking.openURL(normalizeExternalUrl(url)).catch((error) => {
    console.warn('Unable to open external URL.', error);
  });
}

function getExperienceOrganization(item: DiscoveryCardExperience) {
  return item.organization ?? item.company ?? '';
}

function getExperienceKey(item: DiscoveryCardExperience, index: number) {
  return item.id ?? `${item.title}-${getExperienceOrganization(item)}-${item.period ?? index}`;
}

function getEducationKey(item: DiscoveryCardEducation, index: number) {
  return item.id ?? `${item.degree}-${item.school}-${item.period ?? index}`;
}

function getErrorMessage(error: unknown, fallback: string) {
  if (error instanceof Error && error.message) {
    return error.message;
  }

  return fallback;
}

function getCoordinatesKey(coordinates: DeviceCoordinates) {
  return `${coordinates.latitude},${coordinates.longitude}`;
}

function isPremiumRequiredError(error: unknown) {
  if (!(error instanceof ApiError)) {
    return false;
  }

  const payloadCode =
    error.payload &&
      typeof error.payload === 'object' &&
      'error' in error.payload &&
      error.payload.error &&
      typeof error.payload.error === 'object' &&
      'code' in error.payload.error
      ? error.payload.error.code
      : undefined;

  return (
    payloadCode === 'PREMIUM_REQUIRED' ||
    error.message.toUpperCase().includes('PREMIUM_REQUIRED') ||
    error.message.toLowerCase().includes('premium subscription required')
  );
}

function getDefaultFieldValue(field: DiscoveryFilterField) {
  if (field.defaultValue !== undefined) {
    return field.defaultValue;
  }

  if (field.type === 'multi_select') {
    return [];
  }

  if (field.type === 'boolean') {
    return false;
  }

  if (field.type === 'range') {
    return field.min ?? 0;
  }

  return '';
}

function getDefaultSectionValue(section: DiscoveryFilterSection) {
  if (section.defaultValue !== undefined) {
    return section.defaultValue;
  }

  if (section.type === 'multi_select') {
    return [];
  }

  if (section.fields?.length) {
    return Object.fromEntries(section.fields.map((field) => [field.id, getDefaultFieldValue(field)]));
  }

  return '';
}

function isRecordValue(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function sanitizeFieldValue(field: DiscoveryFilterField, rawValue: unknown) {
  if (field.type === 'multi_select') {
    return Array.isArray(rawValue)
      ? rawValue.filter((value): value is string => typeof value === 'string' && value.length > 0)
      : [];
  }

  if (field.type === 'boolean') {
    return Boolean(rawValue);
  }

  if (field.type === 'range') {
    const numericValue =
      typeof rawValue === 'number'
        ? rawValue
        : typeof rawValue === 'string'
          ? Number(rawValue)
          : field.defaultValue;

    return Number.isFinite(numericValue) ? numericValue : field.defaultValue ?? field.min ?? 0;
  }

  if (typeof rawValue !== 'string') {
    return '';
  }

  return rawValue.trim();
}

function sanitizeSectionValue(section: DiscoveryFilterSection, rawValue: unknown) {
  if (section.id === 'goal') {
    return '';
  }

  if (section.type === 'group') {
    const record =
      rawValue && typeof rawValue === 'object' && !Array.isArray(rawValue)
        ? (rawValue as Record<string, unknown>)
        : {};

    return section.fields?.reduce<Record<string, unknown>>((nextValue, field) => {
      const normalized = sanitizeFieldValue(field, record[field.id]);
      const defaultValue = getDefaultFieldValue(field);

      if (JSON.stringify(normalized) !== JSON.stringify(defaultValue)) {
        nextValue[field.id] = normalized;
      }

      return nextValue;
    }, {}) ?? {};
  }

  if (section.type === 'multi_select') {
    return Array.isArray(rawValue)
      ? rawValue.filter((value): value is string => typeof value === 'string' && value.length > 0)
      : [];
  }

  if (typeof rawValue !== 'string') {
    return '';
  }

  return rawValue.trim();
}

function sanitizeDiscoveryFilters(
  filters: DiscoveryAppliedFilters,
  sections: DiscoveryFilterSection[]
) {
  return sections.reduce<DiscoveryAppliedFilters>((nextFilters, section) => {
    const normalized = sanitizeSectionValue(section, filters[section.id]);
    const defaultValue = sanitizeSectionValue(section, getDefaultSectionValue(section));

    const isEmpty =
      normalized === '' ||
      (Array.isArray(normalized) && normalized.length === 0) ||
      (normalized &&
        typeof normalized === 'object' &&
        !Array.isArray(normalized) &&
        Object.keys(normalized).length === 0);

    if (section.id === 'goal' || isEmpty) {
      return nextFilters;
    }

    if (JSON.stringify(normalized) === JSON.stringify(defaultValue)) {
      return nextFilters;
    }

    nextFilters[section.id] = normalized;
    return nextFilters;
  }, {});
}

function withDeviceCoordinates(
  filters: DiscoveryAppliedFilters,
  coordinates: DeviceCoordinates | null
) {
  if (!coordinates) {
    return filters;
  }

  const locationAvailability = isRecordValue(filters.locationAvailability) ? filters.locationAvailability : {};

  return {
    ...filters,
    locationAvailability: {
      ...locationAvailability,
      latitude: coordinates.latitude,
      longitude: coordinates.longitude,
    },
  };
}

function withoutLocationAvailability(filters: DiscoveryAppliedFilters) {
  if (!('locationAvailability' in filters)) {
    return filters;
  }

  const { locationAvailability: _locationAvailability, ...remainingFilters } = filters;
  return remainingFilters;
}

function buildDiscoveryRequestFilters(
  filters: DiscoveryAppliedFilters,
  coordinates: DeviceCoordinates | null,
  shouldIncludeLocationAvailability: boolean
) {
  if (!shouldIncludeLocationAvailability) {
    return withoutLocationAvailability(filters);
  }

  return withDeviceCoordinates(filters, coordinates);
}

function hasDiscoveryQuerySettled({
  isError,
  isSuccess,
}: {
  isError: boolean;
  isSuccess: boolean;
}) {
  return isError || isSuccess;
}

function getGoalOptions(sections: DiscoveryFilterSection[], mode: DiscoveryMode) {
  const goalSection = sections.find((section) => section.id === 'goal');

  if (goalSection?.options?.length) {
    return goalSection.options;
  }

  return getDiscoveryFilterSections(mode).find((section) => section.id === 'goal')?.options ?? [];
}

function getCardActionTargetId(card: DiscoveryCard) {
  return isDiscoveryProfileCard(card) ? card.profileId : card.startupId;
}

function logSwipeError(action: SwipeActionIntent, card: DiscoveryCard, error: unknown) {
  console.log('[DiscoveryDeck] swipe action failed', {
    action,
    cardId: card.id,
    cardSource: card.__source ?? 'api',
    error:
      error instanceof ApiError
        ? {
          message: error.message,
          payload: error.payload,
          status: error.status,
        }
        : error instanceof Error
          ? {
            message: error.message,
            name: error.name,
          }
          : error,
    targetId: getCardActionTargetId(card),
  });
}

function getDiscoveryMatchConversationInput(card: DiscoveryCard) {
  if (isDiscoveryProfileCard(card)) {
    return {
      id: getCardActionTargetId(card),
      name: card.name,
      photoUrl: card.photoUrl,
    };
  }

  return {
    id: getCardActionTargetId(card),
    name: card.name,
    photoUrl: card.logoUrl,
  };
}

function getSwipeMatchConversationId(response: SwipeActionSuccessResponse | null) {
  if (!response?.data) {
    return null;
  }

  return (
    response.data.conversationId ??
    response.data.conversation_id ??
    response.data.roomId ??
    response.data.room_id ??
    null
  );
}

function withAlpha(hexColor: string, alpha: number) {
  const normalized = hexColor.replace('#', '');

  if (normalized.length !== 6) {
    return hexColor;
  }

  const red = parseInt(normalized.slice(0, 2), 16);
  const green = parseInt(normalized.slice(2, 4), 16);
  const blue = parseInt(normalized.slice(4, 6), 16);

  return `rgba(${red}, ${green}, ${blue}, ${alpha})`;
}

function getSafeAccentColor(color?: string) {
  const normalized = color?.trim();

  if (normalized && /^#[\da-f]{6}$/i.test(normalized)) {
    return normalized;
  }

  return '#FF9A3E';
}

function normalizeStringList(items?: string[]) {
  return items
    ?.map((item) => item.trim())
    .filter((item): item is string => item.length > 0) ?? [];
}

function getBadgeKey(badge: DiscoveryCardBadge, index: number) {
  return badge.id ?? `${badge.label}-${index}`;
}

function getCertificationKey(item: DiscoveryCardCertification, index: number) {
  return item.id ?? `${item.name}-${item.issuer ?? 'issuer'}-${item.date ?? index}`;
}

function SkeletonBlock({
  className,
  style,
}: {
  className?: string;
  style?: React.ComponentProps<typeof Animated.View>['style'];
}) {
  const progress = useSharedValue(0);

  React.useEffect(() => {
    progress.value = withRepeat(withTiming(1, { duration: 920 }), -1, true);
  }, [progress]);

  const animatedStyle = useAnimatedStyle(() => ({
    opacity: interpolate(progress.value, [0, 1], [0.42, 0.86]),
  }));

  return (
    <Animated.View
      className={className}
      style={[{ backgroundColor: withAlpha('#FFFFFF', 0.12) }, animatedStyle, style]}
    />
  );
}

function DiscoveryDeckSkeleton() {
  return (
    <View className="flex-1 px-2 pb-1">
      <View
        className="mt-2 flex-1 overflow-hidden rounded-[24px] border border-border p-4"
        style={[Shadows.card, { backgroundColor: '#232323' }]}>
        <SkeletonBlock className="h-[48%] rounded-[20px]" />

        <View className="mt-5 gap-3">
          <SkeletonBlock className="h-4 w-24 rounded-full" style={{ backgroundColor: withAlpha('#FF9A3E', 0.26) }} />
          <SkeletonBlock className="h-8 w-[78%] rounded-[10px]" />
          <SkeletonBlock className="h-4 w-[92%] rounded-full" />
          <SkeletonBlock className="h-4 w-[68%] rounded-full" />
        </View>

        <View className="mt-5 flex-row flex-wrap gap-2">
          <SkeletonBlock className="h-8 w-28 rounded-full" />
          <SkeletonBlock className="h-8 w-24 rounded-full" />
          <SkeletonBlock className="h-8 w-32 rounded-full" />
        </View>

        <View className="mt-auto gap-3">
          <SkeletonBlock className="h-16 rounded-[16px]" />
          <View className="flex-row justify-center gap-5">
            <SkeletonBlock className="h-14 w-14 rounded-full" />
            <SkeletonBlock className="h-16 w-16 rounded-full" style={{ backgroundColor: withAlpha('#FF9A3E', 0.22) }} />
            <SkeletonBlock className="h-14 w-14 rounded-full" />
          </View>
        </View>
      </View>
    </View>
  );
}

function DiscoveryTag({
  item,
  tone = 'default',
}: {
  item: { name: string; type?: string };
  tone?: 'default' | 'availability';
}) {
  const borderColor =
    tone === 'availability' ? 'rgba(152, 162, 179, 0.18)' : 'rgba(215, 148, 87, 0.4)';
  const backgroundColor = tone === 'availability' ? '#2B2D34' : '#2A2117';
  const textColor = tone === 'availability' ? '#98A2B3' : '#FF9A3E';
  const iconColor = tone === 'availability' ? '#98A2B3' : '#FF9A3E';

  return (
    <View
      className="flex-row items-center gap-1.5 rounded-full border px-3 py-1.5"
      style={{ backgroundColor, borderColor }}>
      {tone === 'availability' ? <Ionicons color={iconColor} name="time-outline" size={14} /> : null}
      <AppText className="text-[12px] font-medium" style={{ color: textColor }}>
        {item.name}
      </AppText>
    </View>
  );
}

function SectionLabel({
  icon,
  title,
}: {
  icon?: keyof typeof Ionicons.glyphMap;
  title: string;
}) {
  return (
    <View className="flex-row items-center gap-2">
      {icon ? <Ionicons color="#FF9A3E" name={icon} size={18} /> : null}
      <AppText className="text-[11px] font-bold tracking-[1px] uppercase" tone="muted" variant="label">
        {title}
      </AppText>
    </View>
  );
}

function StartupLogo({
  card,
  size = 96,
}: {
  card: DiscoveryStartupCard;
  size?: number;
}) {
  const initials = card.name
    .split(/\s+/)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase() ?? '')
    .join('');

  if (card.logoUrl) {
    return (
      <Image
        contentFit="cover"
        source={{ uri: card.logoUrl }}
        style={{ borderRadius: 24, height: size, width: size }}
      />
    );
  }

  return (
    <View
      className="items-center justify-center rounded-[24px]"
      style={{
        backgroundColor: '#FFBE3D',
        height: size,
        width: size,
      }}>
      <AppText className="text-[24px] font-bold" style={{ color: '#1E1A12' }}>
        {initials}
      </AppText>
    </View>
  );
}

function MatchScoreRing({ score }: { score: number }) {
  const boundedScore = getBoundedMatchScore(score);
  const color = getMatchScoreColor(boundedScore);
  const radius = (MATCH_SCORE_RING_SIZE - MATCH_SCORE_RING_STROKE_WIDTH) / 2;
  const center = MATCH_SCORE_RING_SIZE / 2;
  const circumference = 2 * Math.PI * radius;
  const strokeDashoffset = circumference * (1 - boundedScore / 100);

  return (
    <View
      className="items-center justify-center"
      style={{ height: MATCH_SCORE_RING_SIZE, width: MATCH_SCORE_RING_SIZE }}>
      <Svg height={MATCH_SCORE_RING_SIZE} width={MATCH_SCORE_RING_SIZE}>
        <Circle
          cx={center}
          cy={center}
          fill="none"
          r={radius}
          stroke={withAlpha(color, 0.18)}
          strokeWidth={MATCH_SCORE_RING_STROKE_WIDTH}
        />
        <Circle
          cx={center}
          cy={center}
          fill="none"
          r={radius}
          stroke={color}
          strokeDasharray={`${circumference} ${circumference}`}
          strokeDashoffset={strokeDashoffset}
          strokeLinecap="round"
          strokeWidth={MATCH_SCORE_RING_STROKE_WIDTH}
          transform={`rotate(-90 ${center} ${center})`}
        />
      </Svg>
      <View className="absolute inset-0 items-center justify-center">
        <AppText className="text-[16px] font-bold" style={{ color }}>
          {boundedScore}%
        </AppText>
      </View>
    </View>
  );
}

function MatchScoreBadge({ label, score }: { label?: string; score: number }) {
  const t = useTranslation();
  const color = getMatchScoreColor(getBoundedMatchScore(score));

  return (
    <View className="shrink-0 items-center gap-1">
      <MatchScoreRing score={score} />
      <View className="max-w-[96px] flex-row items-start justify-center gap-1">
        <Ionicons color={color} name="star" size={12} style={{ marginTop: 1 }} />
        <AppText
          className="min-w-0 text-center text-[11px] leading-[14px]"
          ellipsizeMode="tail"
          numberOfLines={2}
          style={{ color, flexShrink: 1 }}
          variant="bodyStrong">
          {label ?? t('home.deck.strongMatch')}
        </AppText>
      </View>
    </View>
  );
}

function StartupRoleChip({ title }: { title: string }) {
  return (
    <View
      className="max-w-full rounded-full border px-3 py-1.5"
      style={{
        backgroundColor: '#2A2117',
        borderColor: 'rgba(255, 154, 62, 0.35)',
      }}>
      <AppText
        className="text-[12px]"
        ellipsizeMode="tail"
        numberOfLines={1}
        style={{ color: '#FF9A3E' }}
        variant="bodyStrong">
        {title}
      </AppText>
    </View>
  );
}

function formatPremiumValue(
  value: string | number | string[] | boolean | null | undefined,
  t: TFunction
) {
  if (value === null || typeof value === 'undefined') {
    return null;
  }

  if (Array.isArray(value)) {
    return value.length ? value.join(' · ') : null;
  }

  if (typeof value === 'boolean') {
    return value ? t('home.common.yes') : t('home.common.no');
  }

  return String(value).trim() || null;
}

function PremiumValueRow({
  label,
  value,
}: {
  label: string;
  value: string | number | string[] | boolean | null | undefined;
}) {
  const t = useTranslation();
  const formattedValue = formatPremiumValue(value, t);

  if (!formattedValue) {
    return null;
  }

  return (
    <View className="gap-1 rounded-[14px] border border-white/10 bg-[#242424] px-3 py-2.5">
      <AppText className="text-[11px]" tone="muted" variant="label">
        {label}
      </AppText>
      <AppText className="text-[14px] leading-5" variant="bodyStrong">
        {formattedValue}
      </AppText>
    </View>
  );
}

function LockedPremiumField({
  field,
  onUpgradePress,
}: {
  field: Extract<DiscoveryStartupPremiumField<unknown>, { locked: true }>;
  onUpgradePress?: () => void;
}) {
  return (
    <View
      className="gap-3 rounded-[18px] border px-4 py-4"
      style={{
        backgroundColor: '#2B2B2D',
        borderColor: 'rgba(152, 162, 179, 0.24)',
      }}>
      <View className="gap-1">
        <View className="flex-row items-center gap-2">
          <Ionicons color="#FFBE3D" name="lock-closed-outline" size={16} />
          <AppText className="text-[15px]" variant="title">
            {field.label}
          </AppText>
        </View>
        {field.preview ? (
          <AppText className="text-[13px] leading-5" tone="muted">
            {field.preview}
          </AppText>
        ) : null}
      </View>
    </View>
  );
}

function TractionPremiumField({
  field,
  onUpgradePress,
}: {
  field: DiscoveryStartupPremiumField<DiscoveryStartupTraction>;
  onUpgradePress?: () => void;
}) {
  if (field.locked) {
    return <LockedPremiumField field={field} onUpgradePress={onUpgradePress} />;
  }

  return (
    <View className="gap-3">
      <SectionLabel icon="analytics-outline" title={field.label} />
      <View className="gap-2">
        {field.value.items.map((item) => (
          <PremiumValueRow key={item.id} label={item.label} value={item.value} />
        ))}
      </View>
    </View>
  );
}

function LinksPremiumField({
  field,
  onUpgradePress,
}: {
  field: DiscoveryStartupPremiumField<DiscoveryStartupLink[]>;
  onUpgradePress?: () => void;
}) {
  if (field.locked) {
    return <LockedPremiumField field={field} onUpgradePress={onUpgradePress} />;
  }

  const links = field.value.filter((item) => item.url?.trim());

  if (!links.length) {
    return null;
  }

  return (
    <View className="gap-3">
      <SectionLabel icon="link-outline" title={field.label} />
      <View className="flex-row flex-wrap gap-2">
        {links.map((item) => (
          <Pressable
            key={`${item.label}-${item.url}`}
            accessibilityLabel={`Open ${item.label}`}
            accessibilityRole="link"
            className="flex-row items-center gap-1.5 rounded-full border px-3 py-1.5"
            style={{
              backgroundColor: '#202A2D',
              borderColor: 'rgba(72, 187, 120, 0.32)',
            }}
            onPress={() => openExternalUrl(item.url)}>
            <Ionicons color="#48BB78" name="open-outline" size={14} />
            <AppText className="text-[12px]" style={{ color: '#48BB78' }} variant="bodyStrong">
              {item.label}
            </AppText>
          </Pressable>
        ))}
      </View>
    </View>
  );
}

function TeamCompositionPremiumField({
  field,
  onUpgradePress,
}: {
  field: DiscoveryStartupPremiumField<DiscoveryStartupTeamComposition>;
  onUpgradePress?: () => void;
}) {
  const t = useTranslation();

  if (field.locked) {
    return <LockedPremiumField field={field} onUpgradePress={onUpgradePress} />;
  }

  const team = field.value;

  return (
    <View className="gap-3">
      <SectionLabel icon="people-circle-outline" title={field.label} />
      <View className="gap-2">
        <PremiumValueRow label={t('home.deck.founderSetup')} value={team.founderCountLabel ?? team.founderCount} />
        <PremiumValueRow label={t('home.deck.coveredRoles')} value={team.coveredRoles} />
        <PremiumValueRow label={t('home.deck.hasTeamBeyondFounders')} value={team.hasTeam} />
        <PremiumValueRow label={t('home.deck.teamSize')} value={team.teamSize} />
        <PremiumValueRow label={t('home.deck.teamRoles')} value={team.teamRoles} />
        <PremiumValueRow label={t('home.deck.joinedMembers')} value={team.joinedMemberCount} />
      </View>
    </View>
  );
}

function CompensationPremiumField({
  field,
  onUpgradePress,
}: {
  field: DiscoveryStartupPremiumField<DiscoveryStartupCompensation>;
  onUpgradePress?: () => void;
}) {
  const t = useTranslation();

  if (field.locked) {
    return <LockedPremiumField field={field} onUpgradePress={onUpgradePress} />;
  }

  const compensation = field.value;

  return (
    <View className="gap-3">
      <SectionLabel icon="cash-outline" title={field.label} />
      <View className="gap-2">
        <PremiumValueRow label={t('home.deck.equityAvailable')} value={compensation.equityAvailable} />
        <PremiumValueRow label={t('home.deck.equityRange')} value={compensation.equityRange} />
        <PremiumValueRow label={t('home.deck.salaryAvailable')} value={compensation.salaryAvailable} />
        <PremiumValueRow label={t('home.deck.salaryRange')} value={compensation.salaryRange} />
        <PremiumValueRow label={t('home.deck.notes')} value={compensation.notes} />
      </View>
    </View>
  );
}

// Only Joining Startups cards carry open roles and "looking for"; Explore ones carry neither.
function isJoiningStartupCard(card: DiscoveryStartupCard) {
  return Boolean(card.openRoles?.length || card.lookingFor?.length);
}

function StartupPremiumSection({
  card,
  onUpgradePress,
}: {
  card: DiscoveryStartupCard;
  onUpgradePress?: () => void;
}) {
  const t = useTranslation();
  const fields = card.premium?.fields;

  if (!fields) {
    return null;
  }

  return (
    <View className="gap-4">
      {card.premium?.locked ? (
        <View className="gap-1">
          <SectionLabel icon="sparkles-outline" title={t('home.deck.premiumInsights')} />
          <AppText className="text-[13px] leading-5" tone="muted">
            {card.premium.unlockMessage}
          </AppText>
        </View>
      ) : null}
      {fields.traction ? (
        <TractionPremiumField field={fields.traction} onUpgradePress={onUpgradePress} />
      ) : null}
      {fields.teamComposition ? (
        <TeamCompositionPremiumField field={fields.teamComposition} onUpgradePress={onUpgradePress} />
      ) : null}
      {/* Up under the open roles instead on a Joining Startups card (StartupCardContent). */}
      {fields.compensation && !isJoiningStartupCard(card) ? (
        <CompensationPremiumField field={fields.compensation} onUpgradePress={onUpgradePress} />
      ) : null}
      {/* One upgrade call to action for the whole section instead of one per locked field. */}
      {Object.values(fields).some((field) => field?.locked) ? (
        <AppButton
          className="border-[#3A3F48] bg-[#181A1F]"
          label={t('home.deck.upgradePro')}
          labelClassName="text-[#F2F4F7]"
          size="md"
          variant="secondary"
          onPress={onUpgradePress}
        />
      ) : null}
    </View>
  );
}

function StartupJourney({ card }: { card: DiscoveryStartupCard }) {
  const t = useTranslation();

  if (!card.journey?.stages?.length) {
    return null;
  }

  return (
    <View
      className="gap-4 rounded-[22px] border px-4 py-4"
      style={{
        backgroundColor: '#261C15',
        borderColor: 'rgba(255, 154, 62, 0.28)',
      }}>
      <SectionLabel icon="rocket-outline" title={t('home.deck.startupJourney')} />
      <View className="gap-2">
        <View className="flex-row gap-2">
          {card.journey.stages.map((stage, index) => {
            const isCurrent = stage.state === 'current';
            const isCompleted = stage.state === 'completed';

            return (
              <View key={stage.id} className="flex-1 gap-2">
                <View
                  className="h-1.5 rounded-full"
                  style={{
                    backgroundColor: isCurrent || isCompleted ? '#FF9A3E' : 'rgba(152, 162, 179, 0.18)',
                  }}
                />
                <AppText
                  className="text-[11px]"
                  style={{
                    color: isCurrent ? '#FFB05B' : isCompleted ? '#D0D5DD' : '#667085',
                    textAlign: index === card.journey.stages.length - 1 ? 'right' : 'left',
                  }}>
                  {stage.label}
                </AppText>
              </View>
            );
          })}
        </View>
      </View>
    </View>
  );
}

function ProfileBadgePill({ badge }: { badge: DiscoveryCardBadge }) {
  const accentColor = getSafeAccentColor(badge.color);

  return (
    <View
      className="flex-row items-center gap-1.5 rounded-full border px-3 py-1.5"
      style={{
        backgroundColor: withAlpha(accentColor, 0.14),
        borderColor: withAlpha(accentColor, 0.34),
      }}>
      <Ionicons color={accentColor} name={getBadgeIcon(badge.icon)} size={13} />
      <AppText className="text-[12px] font-semibold" numberOfLines={1} style={{ color: accentColor }}>
        {badge.label}
      </AppText>
    </View>
  );
}

function MatchHighlights({
  items,
  title,
}: {
  items: string[];
  title?: string;
}) {
  const t = useTranslation();

  if (!items.length) {
    return null;
  }

  return (
    <View
      className="gap-3 rounded-[20px] border px-4 py-4"
      style={{
        backgroundColor: '#221F19',
        borderColor: 'rgba(255, 154, 62, 0.24)',
      }}>
      <SectionLabel icon="sparkles-outline" title={title ?? t('home.deck.whyYouMatch')} />
      <View className="gap-2.5">
        {items.map((item, index) => (
          <View key={`${item}-${index}`} className="flex-row gap-2.5">
            <View
              className="mt-2 h-1.5 w-1.5 rounded-full"
              style={{ backgroundColor: '#FF9A3E' }}
            />
            <AppText className="min-w-0 flex-1 text-[14px] leading-5" tone="muted">
              {item}
            </AppText>
          </View>
        ))}
      </View>
    </View>
  );
}

// Remote logos and photos can fail (expired LinkedIn links, private storage); show the fallback instead of an empty box.
function LogoBox({ fallback, uri }: { fallback: React.ReactNode; uri?: string | null }) {
  const [failed, setFailed] = React.useState(false);

  if (!uri || failed) {
    return <>{fallback}</>;
  }

  return (
    <View className="h-11 w-11 overflow-hidden rounded-[12px] border border-white/10 bg-white">
      <Image
        contentFit="contain"
        onError={() => setFailed(true)}
        source={{ uri }}
        style={{ height: '100%', width: '100%' }}
      />
    </View>
  );
}

function CertificationCard({ item, index }: { item: DiscoveryCardCertification; index: number }) {
  const t = useTranslation();
  const verificationUrl = item.link?.trim();

  return (
    <AppCard className="rounded-[16px] border border-white/10 bg-[#2C2C2C] p-4">
      <View className="flex-row items-center gap-3.5">
        <LogoBox
          fallback={
            <View
              className="h-11 w-11 items-center justify-center rounded-[12px] border"
              style={{
                backgroundColor: 'rgba(255, 154, 62, 0.12)',
                borderColor: 'rgba(255, 154, 62, 0.22)',
              }}>
              <Ionicons color="#FF9A3E" name="ribbon-outline" size={22} />
            </View>
          }
          uri={item.logoUrl}
        />
        <View className="min-w-0 flex-1 gap-1">
          <AppText className="text-[16px]" numberOfLines={2} variant="title">
            {item.name}
          </AppText>
          {item.issuer || item.date ? (
            <AppText className="text-[13px] text-[#FF9A3E]" numberOfLines={2}>
              {[item.issuer, item.date].filter(Boolean).join(' · ')}
            </AppText>
          ) : null}
        </View>
        {verificationUrl ? (
          <Pressable
            accessibilityLabel={t('home.deck.openCertificationAccessibility', { name: item.name })}
            accessibilityRole="link"
            className="h-9 w-9 items-center justify-center rounded-full"
            onPress={() => openExternalUrl(verificationUrl)}
            style={{ backgroundColor: 'rgba(255, 255, 255, 0.08)' }}>
            <Ionicons color="#D0D5DD" name="open-outline" size={18} />
          </Pressable>
        ) : null}
      </View>
    </AppCard>
  );
}

// Long LinkedIn imports list 15+ certificates; show a few and let people expand.
const CERTIFICATIONS_PREVIEW_COUNT = 3;

// Long bios and startup intros start truncated with a Read more toggle (QA BUG-016).
function ExpandableText({ text }: { text: string }) {
  const t = useTranslation();
  const [expanded, setExpanded] = React.useState(false);
  const isLong = text.length > DISCOVERY_CARD_DESCRIPTION_MAX_LENGTH;

  return (
    <View className="gap-1.5">
      <AppText className="text-[16px] leading-7" tone="muted">
        {expanded || !isLong ? text : truncateText(text, DISCOVERY_CARD_DESCRIPTION_MAX_LENGTH)}
      </AppText>
      {isLong ? (
        <Pressable
          accessibilityRole="button"
          className="self-start active:opacity-70"
          hitSlop={8}
          onPress={() => setExpanded((current) => !current)}>
          <AppText className="text-[14px] text-[#FF9A3E]" variant="bodyStrong">
            {expanded ? t('home.deck.readLess') : t('home.deck.readMore')}
          </AppText>
        </Pressable>
      ) : null}
    </View>
  );
}

const ProfileCardContent = React.memo(function ProfileCardContent({
  card,
  bottomInset = 24,
  refreshControl,
  scrollEnabled = true,
}: {
  card: DiscoveryProfileCard;
  bottomInset?: number;
  refreshControl?: React.ComponentProps<typeof ScrollView>['refreshControl'];
  scrollEnabled?: boolean;
}) {
  const t = useTranslation();
  const bio = card.bio?.trim() ?? '';
  const linkedinUrl = card.linkedinUrl?.trim();
  const badgeItems = card.badges ?? [];
  const highlightItems = normalizeStringList(card.sections?.highlights?.items);
  const highlightsTitle = card.sections?.highlights?.title?.trim() || undefined;
  const languageItems = normalizeStringList(card.sections?.languages?.items ?? card.languages);
  const certificationItems = card.certifications?.items ?? [];
  const [showAllCertifications, setShowAllCertifications] = React.useState(false);
  const visibleCertifications = showAllCertifications
    ? certificationItems
    : certificationItems.slice(0, CERTIFICATIONS_PREVIEW_COUNT);
  // LinkedIn imports store a missing headline as "--"; show nothing instead.
  const headline = /^[\s\-–—]*$/.test(card.headline ?? '') ? '' : card.headline;
  const { width } = useWindowDimensions();
  const isCompactHeader = width < 390;
  const [photoFailed, setPhotoFailed] = React.useState(false);
  const initials = card.name
    .split(/\s+/)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase() ?? '')
    .join('');

  return (
    <ScrollView
      className="flex-1"
      showsVerticalScrollIndicator={false}
      refreshControl={refreshControl}
      scrollEnabled={scrollEnabled}
      contentContainerStyle={{ paddingBottom: bottomInset }}>
      <View>
        <View className="overflow-hidden" style={{ height: 260 }}>
          {card.photoUrl && !photoFailed ? (
            <Image
              cachePolicy="memory-disk"
              contentFit="cover"
              onError={() => setPhotoFailed(true)}
              source={{ uri: toLargePhotoUrl(card.photoUrl) }}
              style={{ height: '100%', width: '100%' }}
              transition={120}
            />
          ) : (
            <View className="h-full w-full items-center justify-center bg-surface-muted pb-16">
              <AppText className="text-[64px] leading-[72px] text-[#FF9A3E]" style={{ opacity: 0.5 }} variant="title">
                {initials}
              </AppText>
            </View>
          )}

          <View
            className="absolute inset-x-0 bottom-0 px-4 pb-4 pt-10"
            style={{ backgroundColor: 'rgba(17, 19, 26, 0.52)' }}>
            <View className="flex-row items-end justify-between gap-3">
              <View className="min-w-0 flex-1 gap-1.5" style={{ flexShrink: 1 }}>
                <AppText
                  className="text-[28px] leading-[34px]"
                  ellipsizeMode="tail"
                  numberOfLines={isCompactHeader ? 2 : 1}
                  style={{ flexShrink: 1 }}
                  variant="hero">
                  {card.age ? `${card.name}, ${card.age}` : card.name}
                </AppText>
                <View className="min-w-0 flex-row items-center gap-2">
                  {headline ? (
                    <AppText
                      className="min-w-0 flex-shrink text-[15px] leading-tight"
                      ellipsizeMode="tail"
                      numberOfLines={2}
                      style={{ color: '#E4E7EC', flexShrink: 1 }}>
                      {headline}
                    </AppText>
                  ) : null}
                  {linkedinUrl ? (
                    <Pressable
                      accessibilityLabel={t('home.deck.openLinkedInAccessibility', { name: card.name })}
                      accessibilityRole="link"
                      className="h-6 w-6 flex-shrink-0 items-center justify-center rounded-full"
                      onPress={() => openExternalUrl(linkedinUrl)}
                      style={{ backgroundColor: 'rgba(10, 102, 194, 0.92)' }}>
                      <Ionicons color="#FFFFFF" name="logo-linkedin" size={15} />
                    </Pressable>
                  ) : null}
                </View>
                {card.location ? (
                  <View className="min-w-0 flex-row flex-wrap items-center gap-x-2 gap-y-1">
                    <View className="min-w-0 flex-row items-center gap-1.5" style={{ flexShrink: 1 }}>
                      <Ionicons color="#98A2B3" name="location-outline" size={16} />
                      <AppText
                        className="min-w-0 text-[14px]"
                        ellipsizeMode="tail"
                        numberOfLines={1}
                        style={{ flexShrink: 1, maxWidth: isCompactHeader ? 190 : 250 }}
                        tone="muted">
                        {card.location.display}
                      </AppText>
                    </View>
                    {typeof card.location.distanceKm === 'number' ? (
                      <AppText
                        className="text-[14px]"
                        ellipsizeMode="tail"
                        numberOfLines={1}
                        style={{ flexShrink: 0 }}
                        tone="signal">
                        {formatDistanceKm(card.location.distanceKm)}
                      </AppText>
                    ) : null}
                  </View>
                ) : null}
              </View>
              {card.match ? <MatchScoreBadge label={card.match.label} score={card.match.score ?? 0} /> : null}
            </View>
          </View>
        </View>

        {badgeItems.length ? (
          <View className="border-b border-border px-4 py-4">
            <View className="flex-row flex-wrap gap-2">
              {badgeItems.map((badge, index) => (
                <ProfileBadgePill key={getBadgeKey(badge, index)} badge={badge} />
              ))}
            </View>
          </View>
        ) : null}
      </View>

      <View className="gap-5 px-4 py-4">
        <MatchHighlights items={highlightItems} title={highlightsTitle} />

        {bio ? <ExpandableText text={bio} /> : null}

        {card.startupIdea ? (
          <View
            className="gap-2.5 rounded-[20px] border px-4 py-4"
            style={{
              backgroundColor: '#2A2117',
              borderColor: 'rgba(255, 154, 62, 0.25)',
            }}>
            <SectionLabel icon="bulb-outline" title={t('home.deck.startupIdea')} />
            <AppText className="text-[16px] leading-6">{card.startupIdea}</AppText>
          </View>
        ) : null}

        {card.interests?.length ? (
          <View className="gap-2.5">
            <SectionLabel title={t('home.deck.industriesInterests')} />
            <View className="flex-row flex-wrap gap-2">
              {card.interests.map((item) => (
                <DiscoveryTag
                  key={item.id}
                  item={item}
                  tone={item.type === 'availability' ? 'availability' : 'default'}
                />
              ))}
            </View>
          </View>
        ) : null}

        {card.skills?.length ? (
          <View className="gap-2.5">
            <SectionLabel title={t('home.deck.skills')} />
            <View className="flex-row flex-wrap gap-2">
              {card.skills.map((item) => (
                <DiscoveryTag key={item.id} item={item} />
              ))}
            </View>
          </View>
        ) : null}

        {card.experience?.length ? (
          <View className="gap-3">
            <SectionLabel icon="briefcase-outline" title={t('home.deck.experience')} />
            {card.experience.map((item, index) => (
              <AppCard
                key={getExperienceKey(item, index)}
                className="rounded-[16px] bg-[#2C2C2C] border border-white/10 border-l-[2.5px] border-l-[#FF9A3E] p-4">
                <View className="flex-row gap-3.5">
                  <LogoBox fallback={null} uri={item.companyLogo} />
                  <View className="min-w-0 flex-1 gap-1.5">
                    <AppText className="text-[16px]" numberOfLines={2} variant="title">
                      {item.title}
                    </AppText>
                    {getExperienceOrganization(item) || item.period ? (
                      <AppText className="text-[13px] text-[#FF9A3E]" numberOfLines={2}>
                        {[getExperienceOrganization(item), item.period].filter(Boolean).join(' · ')}
                      </AppText>
                    ) : null}
                    {item.location ? (
                      <View className="flex-row items-center gap-1">
                        <Ionicons color="#98A2B3" name="location-outline" size={13} />
                        <AppText className="text-[12px]" numberOfLines={1} tone="muted">
                          {item.location}
                        </AppText>
                      </View>
                    ) : null}
                  </View>
                </View>
              </AppCard>
            ))}
          </View>
        ) : null}

        {certificationItems.length ? (
          <View className="gap-3">
            <SectionLabel icon="ribbon-outline" title={t('home.deck.certifications')} />
            {visibleCertifications.map((item, index) => (
              <CertificationCard key={getCertificationKey(item, index)} item={item} index={index} />
            ))}
            {certificationItems.length > CERTIFICATIONS_PREVIEW_COUNT ? (
              <Pressable
                className="self-start rounded-full border border-white/10 px-3.5 py-2 active:opacity-80"
                onPress={() => setShowAllCertifications((current) => !current)}>
                <AppText className="text-[13px] text-[#FF9A3E]" variant="bodyStrong">
                  {showAllCertifications
                    ? t('home.deck.showLessCertifications')
                    : t('home.deck.showMoreCertifications', {
                        count: certificationItems.length - CERTIFICATIONS_PREVIEW_COUNT,
                      })}
                </AppText>
              </Pressable>
            ) : null}
          </View>
        ) : null}

        {card.education?.length ? (
          <View className="gap-3">
            <SectionLabel icon="school-outline" title={t('home.deck.education')} />
            {card.education.map((item, index) => (
              <AppCard key={getEducationKey(item, index)} className="flex-row items-center gap-3.5 rounded-[16px] p-4 bg-[#2C2C2C] border-white/10">
                <LogoBox
                  fallback={<Ionicons color="#FFCD38" name="school-outline" size={24} />}
                  uri={item.schoolLogo}
                />
                <View className="flex-1 gap-0.5">
                  <AppText className="text-[16px]" numberOfLines={2} variant="title">
                    {item.degree}
                  </AppText>
                  <AppText className="text-[13px]" numberOfLines={2} style={{ color: '#FFCD38' }}>
                    {item.school}
                  </AppText>
                  {item.period ? (
                    <AppText className="text-[12px]" numberOfLines={1} tone="muted">
                      {item.period}
                    </AppText>
                  ) : null}
                </View>
              </AppCard>
            ))}
          </View>
        ) : null}

        {languageItems.length ? (
          <View className="flex-row items-center gap-2 pb-1">
            <Ionicons color="#FF9A3E" name="globe-outline" size={20} />
            <AppText className="text-[14px]" tone="muted">
              {languageItems.join(' · ')}
            </AppText>
          </View>
        ) : null}

        {/* Report / Block (App Store guideline 1.2). Startup cards carry no owner user id yet. */}
        <View className="items-center pt-2">
          <UserSafetyButton name={card.name} userId={card.profileId} />
        </View>
      </View>
    </ScrollView>
  );
});

const StartupCardContent = React.memo(function StartupCardContent({
  card,
  bottomInset = 24,
  onPremiumUpgradePress,
  refreshControl,
  scrollEnabled = true,
}: {
  card: DiscoveryStartupCard;
  bottomInset?: number;
  onPremiumUpgradePress?: () => void;
  refreshControl?: React.ComponentProps<typeof ScrollView>['refreshControl'];
  scrollEnabled?: boolean;
}) {
  const t = useTranslation();
  const industryLabels = getStartupIndustryLabels(card.industry);
  const industryPreview = getStartupIndustryPreview(card.industry);
  const hiddenIndustryCount = Math.max(industryLabels.length - 2, 0);
  const teamStageIndustry = normalizeIndustryDisplay(card.teamStage?.industry);
  const stageLabel = card.businessStage?.label ?? card.badge?.label ?? card.teamStage?.stage;
  const intro = card.description?.intro?.trim() || card.summary?.trim() || '';
  const problem = card.description?.problem?.trim();
  const solution = card.description?.solution?.trim();
  const targetUsers = card.description?.targetUsers?.trim();
  const startupInterests = card.interests ?? [];
  const workArrangement = card.workArrangement ?? [];
  // Joining Startups is about the job: roles, offer and who they look for come first.
  // Explore Startups is about the startup (backend sends no roles there).
  const isJoining = isJoiningStartupCard(card);
  const rolesBlock = (
    <>
        {card.openRoles?.length ? (
          <View className="gap-3">
            <SectionLabel icon="briefcase-outline" title={t('home.deck.openRoles')} />
            <View className="flex-row flex-wrap gap-2">
              {card.openRoles.map((role) => (
                <StartupRoleChip key={role.id} title={role.title} />
              ))}
            </View>
          </View>
        ) : null}

        {/* What the startup offers, right under its open roles (Joining Startups). */}
        {isJoining && card.premium?.fields?.compensation ? (
          <CompensationPremiumField field={card.premium.fields.compensation} onUpgradePress={onPremiumUpgradePress} />
        ) : null}

        {card.lookingFor?.length ? (
          <View
            className="gap-2.5 rounded-[20px] border px-4 py-4"
            style={{
              backgroundColor: '#2A261B',
              borderColor: 'rgba(255, 190, 61, 0.28)',
            }}>
            <SectionLabel icon="sparkles-outline" title={t('home.deck.lookingFor')} />
            <AppText className="text-[16px] leading-6" numberOfLines={4}>
              {card.lookingFor.join(' & ')}
            </AppText>
          </View>
        ) : null}
    </>
  );

  return (
    <ScrollView
      className="flex-1"
      showsVerticalScrollIndicator={false}
      refreshControl={refreshControl}
      scrollEnabled={scrollEnabled}
      contentContainerStyle={{ paddingBottom: bottomInset }}>
      <View>
        <View className="overflow-hidden" style={{ height: 260 }}>
          {card.logoUrl ? (
            <Image
              cachePolicy="memory-disk"
              contentFit="cover"
              source={{ uri: card.logoUrl }}
              style={{ height: '100%', width: '100%' }}
              transition={120}
            />
          ) : (
            <View className="h-full w-full bg-surface-muted items-center justify-center">
              <AppText className="text-[48px] font-bold" style={{ color: '#FF9A3E' }}>
                {card.name
                  .split(/\s+/)
                  .slice(0, 2)
                  .map((part) => part[0]?.toUpperCase() ?? '')
                  .join('')}
              </AppText>
            </View>
          )}

          {stageLabel ? (
            <View
              className="absolute top-4 right-4 rounded-full border px-3 py-1"
              style={{
                backgroundColor: 'rgba(42, 33, 23, 0.85)',
                borderColor: 'rgba(255, 154, 62, 0.4)',
              }}>
              <AppText className="text-[11px] uppercase font-bold" style={{ color: '#FF9A3E' }} variant="label">
                {stageLabel}
              </AppText>
            </View>
          ) : null}

          <View
            className="absolute inset-x-0 bottom-0 px-4 pb-4 pt-10"
            style={{ backgroundColor: 'rgba(17, 19, 26, 0.52)' }}>
            <View className="flex-row items-end justify-between gap-3">
              <View className="min-w-0 flex-1 gap-1">
                <AppText className="text-[28px] leading-[34px]" numberOfLines={2} variant="hero">
                  {card.name}
                </AppText>
                <View className="flex-row items-center gap-1.5">
                  <Ionicons color="#E4E7EC" name="briefcase-outline" size={15} />
                  <AppText className="min-w-0 flex-1 text-[14px]" numberOfLines={2} style={{ color: '#E4E7EC' }}>
                    {card.founder?.title && card.founder?.name
                      ? t('home.deck.founderBy', {
                        name: card.founder.name,
                        title: card.founder.title,
                      })
                      : card.founder?.name}
                  </AppText>
                </View>
              </View>
              {card.match ? <MatchScoreBadge label={card.match.label} score={card.match.score ?? 0} /> : null}
            </View>
          </View>
        </View>

        <View className="border-b border-border px-4 py-4">
          <View className="min-w-0 gap-1">
            <View className="w-full flex-row flex-wrap items-center gap-1.5">
              <AppText
                className="min-w-0 text-[17px] leading-tight"
                ellipsizeMode="tail"
                numberOfLines={2}
                style={{ flexShrink: 1 }}
                variant="title">
                {industryPreview}
              </AppText>
              {hiddenIndustryCount > 0 ? (
                <View
                  className="rounded-full border px-2 py-0.5"
                  style={{
                    backgroundColor: 'rgba(152, 162, 179, 0.10)',
                    borderColor: 'rgba(152, 162, 179, 0.18)',
                  }}>
                  <AppText className="text-[11px] leading-[14px]" tone="muted" variant="bodyStrong">
                    +{hiddenIndustryCount}
                  </AppText>
                </View>
              ) : null}
            </View>
            <View className="min-w-0 flex-row items-center gap-1">
              <Ionicons color="#98A2B3" name="people-outline" size={14} />
              <AppText
                className="min-w-0 flex-1 text-[13px]"
                ellipsizeMode="tail"
                numberOfLines={1}
                tone="muted">
                {card.team?.display ?? ''}
              </AppText>
            </View>
          </View>
        </View>
      </View>

      <View className="gap-4 px-4 pb-4 pt-3">
        {intro ? <ExpandableText text={intro} /> : null}

        {isJoining ? rolesBlock : null}

        {/* Website and socials first, right after the description (premium only). */}
        {card.premium?.fields?.links ? (
          <LinksPremiumField field={card.premium.fields.links} onUpgradePress={onPremiumUpgradePress} />
        ) : null}

        {problem || solution || targetUsers ? (
          <View className="gap-3">
            {problem ? (
              <View className="gap-1.5 rounded-[18px] border border-white/10 bg-[#2C2C2C] px-4 py-3.5">
                <SectionLabel icon="alert-circle-outline" title={t('home.deck.problem')} />
                <AppText className="text-[15px] leading-6" tone="muted">
                  {problem}
                </AppText>
              </View>
            ) : null}
            {solution ? (
              <View className="gap-1.5 rounded-[18px] border border-white/10 bg-[#2C2C2C] px-4 py-3.5">
                <SectionLabel icon="bulb-outline" title={t('home.deck.solution')} />
                <AppText className="text-[15px] leading-6" tone="muted">
                  {solution}
                </AppText>
              </View>
            ) : null}
            {targetUsers ? (
              <View className="gap-1.5 rounded-[18px] border border-white/10 bg-[#2C2C2C] px-4 py-3.5">
                <SectionLabel icon="person-circle-outline" title={t('home.deck.targetUsers')} />
                <AppText className="text-[15px] leading-6" tone="muted">
                  {targetUsers}
                </AppText>
              </View>
            ) : null}
          </View>
        ) : null}

        {startupInterests.length ? (
          <View className="gap-2.5">
            <SectionLabel title={t('home.deck.industryInterests')} />
            <View className="flex-row flex-wrap gap-2">
              {startupInterests.map((item) => (
                <DiscoveryTag key={item.id} item={item} />
              ))}
            </View>
          </View>
        ) : null}

        {workArrangement.length ? (
          <View className="gap-2.5">
            <SectionLabel icon="location-outline" title={t('home.deck.workPreference')} />
            <View className="flex-row flex-wrap gap-2">
              {workArrangement.map((item) => (
                <DiscoveryTag key={item.id} item={{ name: item.label, type: 'availability' }} tone="availability" />
              ))}
            </View>
          </View>
        ) : null}

        {isJoining ? null : rolesBlock}

        {card.teamStage ? (
          <View className="gap-3">
            <SectionLabel icon="people-outline" title={t('home.deck.teamStage')} />
            <AppCard className="rounded-[18px] p-4 bg-[#2C2C2C] border-white/10">
              <View className="flex-row flex-wrap gap-y-4">
                <View className="w-1/2 gap-1 pr-2">
                  <AppText className="text-[12px]" tone="muted">
                    {t('home.deck.teamSize')}
                  </AppText>
                  <AppText className="text-[18px]" variant="title">
                    {t(card.teamStage.teamSize === 1 ? 'home.deck.member' : 'home.deck.members', { count: card.teamStage.teamSize })}
                  </AppText>
                </View>
                <View className="w-1/2 gap-1 pl-2">
                  <AppText className="text-[12px]" tone="muted">
                    {t('home.deck.stage')}
                  </AppText>
                  <AppText className="text-[18px]" variant="title">
                    {card.teamStage.stage}
                  </AppText>
                </View>
                <View className="w-1/2 gap-1 pr-2">
                  <AppText className="text-[12px]" tone="muted">
                    {t('home.deck.hiring')}
                  </AppText>
                  <AppText className="text-[18px]" variant="title">
                    {card.teamStage.hiringCount
                      ? t(card.teamStage.hiringCount === 1 ? 'home.deck.role' : 'home.deck.roles', {
                          count: card.teamStage.hiringCount,
                        })
                      : t('home.deck.notHiring')}
                  </AppText>
                </View>
                <View className="w-full gap-1">
                  <AppText className="text-[12px]" tone="muted">
                    {t('home.deck.industry')}
                  </AppText>
                  <AppText className="text-[18px] leading-[23px]" variant="title">
                    {teamStageIndustry}
                  </AppText>
                </View>
              </View>
            </AppCard>
          </View>
        ) : null}

        <StartupJourney card={card} />

        <StartupPremiumSection card={card} onUpgradePress={onPremiumUpgradePress} />

        {/* Report / Block the founder behind the startup (App Store guideline 1.2). */}
        <View className="items-center pt-2">
          <UserSafetyButton name={card.founder.name} userId={card.founder.userId} />
        </View>
      </View>
    </ScrollView>
  );
});

export const DiscoveryCardContent = React.memo(function DiscoveryCardContent({
  bottomInset = 24,
  card,
  onPremiumUpgradePress,
  refreshControl,
  scrollEnabled = true,
}: {
  bottomInset?: number;
  card: DiscoveryCard;
  onPremiumUpgradePress?: () => void;
  refreshControl?: React.ComponentProps<typeof ScrollView>['refreshControl'];
  scrollEnabled?: boolean;
}) {
  return isDiscoveryProfileCard(card) ? (
    <ProfileCardContent
      bottomInset={bottomInset}
      card={card}
      refreshControl={refreshControl}
      scrollEnabled={scrollEnabled}
    />
  ) : (
    <StartupCardContent
      bottomInset={bottomInset}
      card={card}
      onPremiumUpgradePress={onPremiumUpgradePress}
      refreshControl={refreshControl}
      scrollEnabled={scrollEnabled}
    />
  );
});

function DeckActionButton({
  color,
  disabled,
  icon,
  label,
  onPress,
  size = 'medium',
}: {
  color: string;
  disabled?: boolean;
  icon: keyof typeof Ionicons.glyphMap;
  label: string;
  onPress: () => void;
  size?: 'small' | 'medium' | 'large';
}) {
  const iconSize = size === 'large' ? 28 : size === 'medium' ? 24 : 20;

  return (
    <Pressable
      className="items-center gap-1"
      disabled={disabled}
      onPress={onPress}
      style={{ opacity: disabled ? 0.35 : 1, minWidth: 48 }}>
      <Ionicons color={color} name={icon} size={iconSize} />
      <AppText className="text-[11px]" style={{ color: '#98A2B3' }}>
        {label}
      </AppText>
    </Pressable>
  );
}

function EmptyState({
  isFilteredEmpty,
  isLoadingMore,
  connectedCount,
  onClearFilters,
  onShowMore,
  onStartOver,
  skippedCount,
}: {
  connectedCount: number;
  isFilteredEmpty: boolean;
  isLoadingMore: boolean;
  onClearFilters: () => void;
  onShowMore?: () => void;
  onStartOver: () => void;
  skippedCount: number;
}) {
  const t = useTranslation();
  const hasActivity = connectedCount > 0 || skippedCount > 0;

  return (
    <View className="items-center px-8">
      <View
        className="h-16 w-16 items-center justify-center rounded-[18px]"
        style={{ backgroundColor: '#332F2B', borderColor: '#4A4038', borderWidth: 1 }}>
        <Ionicons
          color="#FF9836"
          name={isLoadingMore ? 'hourglass-outline' : 'search-outline'}
          size={26}
        />
      </View>

      <View className="mt-5 items-center">
        <AppText align="center" className="text-[20px] leading-[26px]" variant="subtitle">
          {isLoadingMore
            ? t('home.deck.emptyLoadingTitle')
            : isFilteredEmpty
              ? t('home.deck.filteredEmptyTitle')
              : t('home.deck.emptyTitle')}
        </AppText>
        <AppText align="center" className="mt-2 max-w-[280px] text-[14px] leading-5" tone="muted">
          {isLoadingMore
            ? t('home.deck.emptyLoadingDescription')
            : isFilteredEmpty
              ? t('home.deck.filteredEmptyDescription')
              : t('home.deck.emptyDescription')}
        </AppText>

        {hasActivity ? (
          <AppText align="center" className="mt-3 text-[12px] leading-[17px]" tone="muted">
            {t('home.deck.activitySummary', {
              connected: connectedCount,
              skipped: skippedCount,
            })}
          </AppText>
        ) : null}
      </View>

      {!isLoadingMore ? (
        <Pressable
          className="mt-6 h-12 flex-row items-center justify-center gap-2 rounded-[14px] px-5"
          onPress={isFilteredEmpty ? onClearFilters : onStartOver}
          style={{ backgroundColor: '#FF9836' }}>
          <Ionicons color="#1A120B" name={isFilteredEmpty ? 'close-circle-outline' : 'refresh'} size={17} />
          <AppText className="text-[15px]" style={{ color: '#1A120B' }} variant="bodyStrong">
            {isFilteredEmpty ? t('home.deck.clearFilters') : t('home.deck.refreshResults')}
          </AppText>
        </Pressable>
      ) : null}

      {!isLoadingMore && onShowMore ? (
        <Pressable
          className="mt-3 h-12 flex-row items-center justify-center gap-2 rounded-[14px] border px-5"
          onPress={onShowMore}
          style={{ borderColor: '#FF9836' }}>
          <Ionicons color="#FF9836" name="people-outline" size={17} />
          <AppText className="text-[15px]" style={{ color: '#FF9836' }} variant="bodyStrong">
            {t('home.deck.showMoreCandidates')}
          </AppText>
        </Pressable>
      ) : null}
    </View>
  );
}

export function DiscoveryDeck() {
  const router = useRouter();
  const profileCompleteness = useProfileCompleteness();
  const t = useTranslation();
  const myProfile = useMyProfile();
  // New accounts swipe only after adding a photo (QA 17 Nov); the backend also rejects with PHOTO_REQUIRED.
  const isMissingProfilePhoto = myProfile.data?.data.hasProfilePhoto === false;
  const askForProfilePhoto = React.useCallback(() => {
    showAlert(t('home.deck.photoRequired.title'), t('home.deck.photoRequired.message'), [
      { style: 'cancel', text: t('home.deck.photoRequired.later') },
      { onPress: () => router.push('/profile/edit' as never), text: t('home.deck.photoRequired.add') },
    ]);
  }, [router, t]);
  const queryClient = useQueryClient();
  const { height, width } = useWindowDimensions();
  const { isHydrated: isAuthHydrated, refreshSession, session } = useAuth();
  const usingMockCards = isDiscoveryCardsMockEnabled();
  const shouldMergeMockCards = isMergeMockDiscoveryCardsEnabled();
  const notificationsQuery = useNotifications();
  const { mutateAsync: updateProfileLocationAsync } = useUpdateProfileLocation();
  const { isConnectXProActive, presentPaywallForOffering, supported } = useRevenueCat();
  const hasAdvancedDiscoveryFilters = isConnectXProActive || session?.premium?.isPremium === true;

  React.useEffect(() => {
    console.log('[DiscoveryDeck] session premium', {
      hasAdvancedDiscoveryFilters,
      isConnectXProActive,
      premium: session?.premium ?? null,
      isPremium: session?.premium?.isPremium,
    });
    console.log(isConnectXProActive,"isconnectxproactivess")
  }, [hasAdvancedDiscoveryFilters, isConnectXProActive, session?.premium]);
  const [mockCards, setMockCards] = React.useState<DiscoveryCard[]>(getFallbackCards(null));
  const [restoredCards, setRestoredCards] = React.useState<DiscoveryCard[]>([]);
  const [dismissedMergedMockCardIds, setDismissedMergedMockCardIds] = React.useState<Set<string>>(
    () => new Set()
  );
  const [history, setHistory] = React.useState<DiscoverySwipeHistoryEntry[]>([]);
  const [lastSuccessfulCards, setLastSuccessfulCards] = React.useState<DiscoveryCard[]>([]);
  const [actionError, setActionError] = React.useState<string | null>(null);
  const [matchState, setMatchState] = React.useState<MatchState | null>(null);
  const [filterError, setFilterError] = React.useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = React.useState(false);
  const [isFilterVisible, setIsFilterVisible] = React.useState(false);
  const [isApplyingFilters, setIsApplyingFilters] = React.useState(false);
  const [sheetMode, setSheetMode] = React.useState<DiscoveryMode>(DEFAULT_FILTER_MODE);
  const [appliedMode, setAppliedMode] = React.useState<DiscoveryMode | null>(null);
  const [appliedFilters, setAppliedFilters] = React.useState<DiscoveryAppliedFilters>({});
  // Free-text search over role, bio, skills, industry, experience and education (#160).
  const [searchQuery, setSearchQuery] = React.useState('');
  const [deviceCoordinates, setDeviceCoordinates] = React.useState<DeviceCoordinates | null>(null);
  const [hasResolvedAuthSessionSetup, setHasResolvedAuthSessionSetup] = React.useState(false);
  const [hasResolvedInitialLocation, setHasResolvedInitialLocation] = React.useState(false);
  const [shouldIncludeLocationAvailability, setShouldIncludeLocationAvailability] =
    React.useState(false);
  const translateX = useSharedValue(0);
  const translateY = useSharedValue(0);
  const nextCardScale = useSharedValue(0.96);
  const currentCardRef = React.useRef<DiscoveryCard | null>(null);
  const pendingCardAdvanceResetRef = React.useRef<string | null>(null);
  const usingFallbackRef = React.useRef(false);
  const hasShownGuaranteedMockMatchRef = React.useRef(false);
  const hasRequestedDeviceCoordinatesRef = React.useRef(false);
  const lastSyncedProfileLocationKeyRef = React.useRef<string | null>(null);

  const hasSyncedAuthSession =
    !session ||
    session.authPhase !== 'authenticated' ||
    Boolean(session.authSessionSyncedAt) ||
    Boolean(session.isDevelopmentBypass);
  const canResolveDiscoveryAuthSetup =
    isAuthHydrated && (hasSyncedAuthSession || session?.authPhase === 'authenticated');

  React.useEffect(() => {
    console.log('[DiscoveryDeck] bootstrap gates', {
      authPhase: session?.authPhase ?? null,
      canResolveDiscoveryAuthSetup,
      authSessionSource: session?.authSessionSource ?? null,
      authSessionSyncedAt: session?.authSessionSyncedAt ?? null,
      hasResolvedAuthSessionSetup,
      hasResolvedInitialLocation,
      hasSyncedAuthSession,
      isAuthHydrated,
      queryEnabled: hasResolvedAuthSessionSetup && hasResolvedInitialLocation,
      usingMockCards,
    });
  }, [
    canResolveDiscoveryAuthSetup,
    hasResolvedAuthSessionSetup,
    hasResolvedInitialLocation,
    hasSyncedAuthSession,
    isAuthHydrated,
    session?.authPhase,
    session?.authSessionSource,
    session?.authSessionSyncedAt,
    usingMockCards,
  ]);

  React.useEffect(() => {
    if (!canResolveDiscoveryAuthSetup) {
      console.log('[DiscoveryDeck] waiting for auth session setup', {
        canResolveDiscoveryAuthSetup,
        hasSyncedAuthSession,
        isAuthHydrated,
      });
      return;
    }

    if (session?.authPhase === 'authenticated' && !hasSyncedAuthSession) {
      console.log('[DiscoveryDeck] proceeding before auth session sync metadata is set', {
        authSessionSource: session.authSessionSource ?? null,
        authSessionSyncedAt: session.authSessionSyncedAt ?? null,
      });
    }

    const localOnboardingMode = loadOnboardingDiscoveryPreference()?.mode ?? null;
    const defaultMode =
      session?.authSessionSource === 'api'
        ? session.defaultDiscoveryMode
        : localOnboardingMode ?? session?.defaultDiscoveryMode ?? null;

    const initialMode = defaultMode ?? DEFAULT_FILTER_MODE;

    setSheetMode(initialMode);
    setAppliedMode(initialMode);
    setAppliedDiscoveryMode(initialMode);

    setAppliedFilters({});
    setShouldIncludeLocationAvailability(false);
    setHasResolvedAuthSessionSetup(true);
    console.log('[DiscoveryDeck] auth session setup resolved', {
      appliedMode: initialMode,
      authSessionSource: session?.authSessionSource ?? null,
    });
  }, [
    canResolveDiscoveryAuthSetup,
    hasSyncedAuthSession,
    isAuthHydrated,
    session?.authPhase,
    session?.authSessionSource,
    session?.authSessionSyncedAt,
    session?.defaultDiscoveryMode,
  ]);

  const filterOptionsQuery = useDiscoveryFilterOptions(sheetMode, isFilterVisible);
  const matchingFilterOptionsResponse =
    filterOptionsQuery.data?.data.mode === sheetMode ? filterOptionsQuery.data : undefined;
  const isFilterOptionsLoading =
    !matchingFilterOptionsResponse && (filterOptionsQuery.isLoading || filterOptionsQuery.isFetching);
  const filterOptionsErrorMessage = React.useMemo(
    () =>
      filterOptionsQuery.error
        ? getErrorMessage(filterOptionsQuery.error, t('home.deck.filterOptionsFallbackError'))
        : null,
    [filterOptionsQuery.error, t]
  );
  React.useEffect(() => {
    console.log('discovery filter-options query state', {
      isFilterVisible,
      responseMode: filterOptionsQuery.data?.data.mode,
      sheetMode,
    });
  }, [filterOptionsQuery.data?.data.mode, isFilterVisible, sheetMode]);

  const filterSections = React.useMemo(
    () => getDiscoveryFilterSections(sheetMode, matchingFilterOptionsResponse),
    [matchingFilterOptionsResponse, sheetMode]
  );
  const goalOptions = getGoalOptions(filterSections, sheetMode);
  const appliedFilterOptionsResponse =
    filterOptionsQuery.data?.data.mode === (appliedMode ?? DEFAULT_FILTER_MODE)
      ? filterOptionsQuery.data
      : undefined;

  const appliedSections = React.useMemo(
    () => getDiscoveryFilterSections(appliedMode ?? DEFAULT_FILTER_MODE, appliedFilterOptionsResponse),
    [appliedFilterOptionsResponse, appliedMode]
  );

  const sanitizedAppliedFilters = React.useMemo(
    () => sanitizeDiscoveryFilters(appliedFilters, appliedSections),
    [appliedFilters, appliedSections]
  );
  const requestFilters = React.useMemo(() => {
    const filters = buildDiscoveryRequestFilters(
      sanitizedAppliedFilters,
      deviceCoordinates,
      shouldIncludeLocationAvailability
    );

    return searchQuery ? { ...filters, q: searchQuery } : filters;
  }, [deviceCoordinates, sanitizedAppliedFilters, searchQuery, shouldIncludeLocationAvailability]);

  // "Show more candidates" on an empty deck: the backend then adds the cards below the minimum.
  const [includeBelowMinimum, setIncludeBelowMinimum] = React.useState(false);
  React.useEffect(() => {
    setIncludeBelowMinimum(false);
  }, [appliedMode, requestFilters]);

  const discoveryRequest = React.useMemo<Omit<DiscoveryCardsRequest, 'pagination'>>(() => {
    const hasRequestFilters = Object.keys(requestFilters).length > 0;
    const belowMinimum = includeBelowMinimum ? { includeBelowMinimum: true } : {};

    if (!appliedMode) {
      if (!hasRequestFilters) {
        return belowMinimum;
      }

      return {
        filters: requestFilters,
        ...belowMinimum,
      };
    }

    return {
      context: {
        mode: appliedMode,
      },
      filters: {
        goalId: GOAL_ID_BY_MODE[appliedMode],
        ...requestFilters,
      },
      ...belowMinimum,
    };
  }, [appliedMode, includeBelowMinimum, requestFilters]);

  const discoveryQuery = useDiscoveryCards(
    discoveryRequest,
    DISCOVERY_PAGE_LIMIT,
    hasResolvedAuthSessionSetup && hasResolvedInitialLocation
  );
  // Dismissing "continue onboarding" goes back to the last mode whose cards loaded.
  const lastLoadedModeRef = React.useRef<DiscoveryMode | null>(null);
  const revertModeRef = React.useRef<() => void>(() => undefined);
  const handleOnboardingDismissed = React.useCallback(() => revertModeRef.current(), []);
  const { handleOnboardingRequired, onboardingRequiredSheetProps } =
    useDiscoveryOnboardingRequiredHandler(handleOnboardingDismissed);

  React.useEffect(() => {
    if (discoveryQuery.isSuccess && !discoveryQuery.isPlaceholderData && appliedMode) {
      lastLoadedModeRef.current = appliedMode;
    }
  }, [appliedMode, discoveryQuery.isPlaceholderData, discoveryQuery.isSuccess]);
  const rewindAction = useRewindAction();
  const swipeAction = useSwipeAction();
  const viewerContext = useViewerContext();

  React.useEffect(() => {
    if (!hasDiscoveryQuerySettled(discoveryQuery)) {
      return;
    }

    console.log('[DiscoveryDeck] discovery fetch settled', {
      shouldIncludeLocationAvailability,
    });
  }, [discoveryQuery, shouldIncludeLocationAvailability]);

  const loadDeviceCoordinates = React.useCallback(async (requestPermissionIfNeeded = true) => {
    try {
      const existingPermission = await Location.getForegroundPermissionsAsync();
      const permission =
        existingPermission.status === Location.PermissionStatus.GRANTED
          ? existingPermission
          : requestPermissionIfNeeded
            ? await Location.requestForegroundPermissionsAsync()
            : existingPermission;

      if (permission.status !== Location.PermissionStatus.GRANTED) {
        return null;
      }

      const position =
        (await Location.getLastKnownPositionAsync()) ??
        (await Location.getCurrentPositionAsync({
          accuracy: Location.Accuracy.Balanced,
        }));

      if (!position?.coords) {
        return null;
      }

      const nextCoordinates = {
        latitude: position.coords.latitude,
        longitude: position.coords.longitude,
      };

      setDeviceCoordinates((currentCoordinates) => {
        if (
          currentCoordinates?.latitude === nextCoordinates.latitude &&
          currentCoordinates?.longitude === nextCoordinates.longitude
        ) {
          return currentCoordinates;
        }

        return nextCoordinates;
      });

      return nextCoordinates;
    } catch (error) {
      console.warn('Unable to load device coordinates for discovery.', error);
      return null;
    }
  }, []);

  const syncProfileLocationCoordinates = React.useCallback(
    async (coordinates: DeviceCoordinates | null) => {
      if (
        !coordinates ||
        session?.authPhase !== 'authenticated' ||
        session.isDevelopmentBypass
      ) {
        return;
      }

      const userKey = session.user?.id ?? session.email;
      const coordinatesKey = `${userKey}:${getCoordinatesKey(coordinates)}`;

      if (lastSyncedProfileLocationKeyRef.current === coordinatesKey) {
        return;
      }

      try {
        await updateProfileLocationAsync({
          latitude: coordinates.latitude,
          longitude: coordinates.longitude,
        });
        lastSyncedProfileLocationKeyRef.current = coordinatesKey;
      } catch (error) {
        if (isExpoDevModeEnabled()) {
          console.warn('[DiscoveryDeck] failed to update profile location coordinates', error);
        }
      }
    },
    [
      session?.authPhase,
      session?.email,
      session?.isDevelopmentBypass,
      session?.user?.id,
      updateProfileLocationAsync,
    ]
  );

  React.useEffect(() => {
    if (!canResolveDiscoveryAuthSetup) {
      return;
    }

    if (hasRequestedDeviceCoordinatesRef.current) {
      return;
    }

    hasRequestedDeviceCoordinatesRef.current = true;
    void (async () => {
      try {
        console.log('[DiscoveryDeck] resolving initial location');
        const coordinates = await Promise.race([
          loadDeviceCoordinates(true),
          new Promise<null>((resolve) => {
            setTimeout(() => resolve(null), DISCOVERY_LOCATION_TIMEOUT_MS);
          }),
        ]);
        void syncProfileLocationCoordinates(coordinates);
      } finally {
        setHasResolvedInitialLocation(true);
        console.log('[DiscoveryDeck] initial location resolved', {
          timedOutAfterMs: DISCOVERY_LOCATION_TIMEOUT_MS,
        });
      }
    })();
  }, [canResolveDiscoveryAuthSetup, loadDeviceCoordinates, syncProfileLocationCoordinates]);

  React.useEffect(() => {
    console.log('[DiscoveryDeck] query input on enter/update', {
      enabled: hasResolvedAuthSessionSetup && hasResolvedInitialLocation,
      hasResolvedAuthSessionSetup,
      hasResolvedInitialLocation,
      request: discoveryRequest,
      shouldIncludeLocationAvailability,
    });
  }, [
    discoveryRequest,
    hasResolvedAuthSessionSetup,
    hasResolvedInitialLocation,
    shouldIncludeLocationAvailability,
  ]);


  const liveCards = React.useMemo(() => flattenUniqueCards(discoveryQuery.data), [discoveryQuery.data]);

  React.useEffect(() => {
    if (liveCards.length > 0) {
      setLastSuccessfulCards(liveCards);
    }
  }, [liveCards]);

  const shouldKeepLastSuccessfulCards =
    !discoveryQuery.isSuccess && (discoveryQuery.isLoading || discoveryQuery.isFetching);
  const effectiveLiveCards = React.useMemo(
    () => (liveCards.length > 0 ? liveCards : shouldKeepLastSuccessfulCards ? lastSuccessfulCards : []),
    [lastSuccessfulCards, liveCards, shouldKeepLastSuccessfulCards]
  );
  const usingLocalMockCards = usingMockCards;
  const baseCards = React.useMemo(
    () => {
      const candidateCards =
        !usingLocalMockCards && shouldMergeMockCards
          ? [
            ...mockCards,
            ...effectiveLiveCards.filter(
              (card) => !mockCards.some((mockCard) => mockCard.id === card.id)
            ),
          ]
          : usingLocalMockCards
            ? mockCards
            : effectiveLiveCards;

      return candidateCards.filter((card) => !dismissedMergedMockCardIds.has(card.id));
    },
    [
      dismissedMergedMockCardIds,
      effectiveLiveCards,
      mockCards,
      shouldMergeMockCards,
      usingLocalMockCards,
    ]
  );
  const cards = React.useMemo(() => {
    const baseIds = new Set(baseCards.map((card) => card.id));
    return [...restoredCards.filter((card) => !baseIds.has(card.id)), ...baseCards];
  }, [baseCards, restoredCards]);
  const handleRefreshDiscovery = React.useCallback(async () => {
    const nextDeviceCoordinates = await loadDeviceCoordinates(true);
    await syncProfileLocationCoordinates(nextDeviceCoordinates ?? deviceCoordinates);

    if (usingLocalMockCards) {
      setMockCards(getFallbackCards(appliedMode));
      hasShownGuaranteedMockMatchRef.current = false;
      setDismissedMergedMockCardIds(new Set());
      return;
    }

    setDismissedMergedMockCardIds(new Set());
    await discoveryQuery.refetch();
  }, [
    appliedMode,
    deviceCoordinates,
    discoveryQuery,
    loadDeviceCoordinates,
    syncProfileLocationCoordinates,
    usingLocalMockCards,
  ]);
  const handleStartOver = React.useCallback(async () => {
    setHistory([]);
    setRestoredCards([]);
    setDismissedMergedMockCardIds(new Set());
    setMatchState(null);
    setActionError(null);
    hasShownGuaranteedMockMatchRef.current = false;

    if (usingLocalMockCards) {
      setMockCards(getFallbackCards(appliedMode));
      return;
    }

    await discoveryQuery.refetch();
  }, [appliedMode, discoveryQuery, usingLocalMockCards]);

  const discoveryRefreshControl = React.useMemo(
    () => (
      <RefreshControl
        refreshing={discoveryQuery.isRefetching}
        tintColor="#FF9A3E"
        onRefresh={handleRefreshDiscovery}
      />
    ),
    [discoveryQuery.isRefetching, handleRefreshDiscovery]
  );

  const currentItem = cards[0] ?? null;
  const nextItem = cards[1] ?? null;
  const remainingCards = cards.length;
  const connectedCount = history.filter(
    (entry) => entry.action === 'like' || entry.action === 'super_like'
  ).length;
  const skippedCount = history.filter((entry) => entry.action === 'pass').length;
  const floatingActionsContentPadding = FLOATING_ACTIONS_CONTENT_PADDING;
  const appliedFilterCount = React.useMemo(
    () => countAppliedDiscoveryFilters(sanitizedAppliedFilters),
    [sanitizedAppliedFilters]
  );
  const unreadNotificationCount = notificationsQuery.data?.data.unreadCount ?? 0;

  currentCardRef.current = currentItem;
  usingFallbackRef.current = usingLocalMockCards;

  React.useLayoutEffect(() => {
    const pendingCardId = pendingCardAdvanceResetRef.current;

    if (!pendingCardId || currentItem?.id === pendingCardId) {
      return;
    }

    pendingCardAdvanceResetRef.current = null;
    translateX.value = 0;
    translateY.value = 0;
    nextCardScale.value = 0.96;
    setIsSubmitting(false);
  }, [currentItem?.id, nextCardScale, translateX, translateY]);

  React.useEffect(() => {
    if (usingFallbackRef.current) {
      return;
    }

    if (
      remainingCards <= PRELOAD_THRESHOLD &&
      discoveryQuery.hasNextPage &&
      !discoveryQuery.isFetchingNextPage
    ) {
      void discoveryQuery.fetchNextPage();
    }
  }, [
    discoveryQuery,
    discoveryQuery.hasNextPage,
    discoveryQuery.isFetchingNextPage,
    remainingCards,
    usingLocalMockCards,
  ]);

  React.useEffect(() => {
    if (discoveryQuery.isError && handleOnboardingRequired(discoveryQuery.error)) {
      return;
    }

    if (!discoveryQuery.isError || !isPremiumRequiredError(discoveryQuery.error)) {
      return;
    }

    setFilterError(
      getErrorMessage(discoveryQuery.error, t('home.deck.advancedFiltersPremiumError'))
    );
  }, [discoveryQuery.error, discoveryQuery.isError, handleOnboardingRequired, t]);

  React.useEffect(() => {
    setMockCards(getFallbackCards(appliedMode));
    setRestoredCards([]);
    setDismissedMergedMockCardIds(new Set());
    setHistory([]);
    setActionError(null);
    setMatchState(null);
    hasShownGuaranteedMockMatchRef.current = false;
    translateX.value = 0;
    translateY.value = 0;
    nextCardScale.value = 0.96;
  }, [appliedMode, discoveryRequest, nextCardScale, translateX, translateY]);

  const resetCardPosition = React.useCallback(() => {
    translateX.value = withSpring(0);
    translateY.value = withSpring(0);
    nextCardScale.value = withSpring(0.96);
  }, [nextCardScale, translateX, translateY]);

  const maybePresentBoostPaywall = React.useCallback(async () => {
    if (!supported) {
      setActionError(t('home.deck.boostNativeError'));
      return;
    }

    try {
      const result = await presentPaywallForOffering(REVENUECAT_OFFERING_IDS.discoverySpotlights);

      if (
        result !== PAYWALL_RESULT.PURCHASED &&
        result !== PAYWALL_RESULT.RESTORED &&
        result !== PAYWALL_RESULT.CANCELLED
      ) {
        setActionError(t('home.deck.noBoostsRemaining'));
      }
    } catch (error) {
      setActionError(getErrorMessage(error, t('home.deck.boostPurchaseError')));
    }
  }, [presentPaywallForOffering, supported, t]);

  const handlePresentConnectXProPaywall = React.useCallback(async () => {
    if (!supported) {
      setActionError(t('home.deck.proNativeError'));
      return;
    }

    try {
      await presentPaywallForOffering(REVENUECAT_OFFERING_IDS.connectXPro);
    } catch (error) {
      setActionError(getErrorMessage(error, t('home.deck.proUpgradeError')));
    }
  }, [presentPaywallForOffering, supported, t]);

  // Advance the deck to the next card. Safe to call before the network settles.
  const advanceDeck = React.useCallback(
    (activeCard: DiscoveryCard, action: SwipeActionIntent, direction?: SwipeDirection) => {
      pendingCardAdvanceResetRef.current = activeCard.id;
      // Rewound cards are restored from local state, so clear that copy.
      setRestoredCards((current) => current.filter((card) => card.id !== activeCard.id));
      setHistory((current) => [...current.slice(-19), { action, card: activeCard }]);
      setActionError(null);

      if (direction) {
        triggerSwipeHaptic(direction);
      }
    },
    []
  );

  const presentLocalMatch = React.useCallback(
    async (activeCard: DiscoveryCard, action: SwipeActionIntent) => {
      if (action !== 'like' && action !== 'super_like') {
        return;
      }

      const matched =
        !hasShownGuaranteedMockMatchRef.current || Math.random() < MOCK_MATCH_RANDOM_CHANCE;
      hasShownGuaranteedMockMatchRef.current = true;

      if (!matched) {
        return;
      }

      let conversationId: string | null = null;
      let matchId: string | null = null;

      try {
        conversationId = await upsertDiscoveryMatchConversation(
          getDiscoveryMatchConversationInput(activeCard)
        );
        const generatedMatch = upsertGeneratedMockMatch(activeCard, conversationId);
        matchId = generatedMatch.item.matchId;
        void queryClient.invalidateQueries({ queryKey: chatQueryKeys.conversationsRoot });
        void queryClient.invalidateQueries({ queryKey: matchesQueryKeys.all });
      } catch (error) {
        console.warn('Unable to create local mock match records for discovery match.', error);
      }

      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      setMatchState({ card: activeCard, conversationId, matchId });
    },
    [queryClient]
  );

  const presentRemoteMatch = React.useCallback(
    async (
      activeCard: DiscoveryCard,
      action: SwipeActionIntent,
      swipeResponse: SwipeActionSuccessResponse | null
    ) => {
      if ((action !== 'like' && action !== 'super_like') || !swipeResponse?.data.isMatch) {
        return;
      }

      const conversationId = getSwipeMatchConversationId(swipeResponse);
      const matchId = swipeResponse?.data.matchId ?? null;
      void queryClient.invalidateQueries({ queryKey: chatDemoQueryKeys.conversationsRoot });
      void queryClient.invalidateQueries({ queryKey: matchesQueryKeys.all });

      if (!conversationId) {
        console.warn('Discovery match response did not include a chat conversation id.', {
          matchId,
          response: swipeResponse,
        });
      }

      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      setMatchState({ card: activeCard, conversationId, matchId });
    },
    [queryClient]
  );

  const handleSwipeAction = React.useCallback(
    async (action: SwipeActionIntent, direction?: SwipeDirection) => {
      const activeCard = currentCardRef.current;

      if (!activeCard) {
        setIsSubmitting(false);
        resetCardPosition();
        return;
      }

      const shouldHandleLocally = usingFallbackRef.current || isMergedMockCard(activeCard);

      if (!shouldHandleLocally && isMissingProfilePhoto) {
        setIsSubmitting(false);
        resetCardPosition();
        askForProfilePhoto();
        return;
      }

      // Mock/local cards resolve synchronously, so advance immediately.
      if (shouldHandleLocally) {
        if (usingFallbackRef.current) {
          setMockCards((current) => current.filter((item) => item.id !== activeCard.id));
        } else {
          setDismissedMergedMockCardIds((current) => new Set(current).add(activeCard.id));
        }

        advanceDeck(activeCard, action, direction);
        void presentLocalMatch(activeCard, action);
        return;
      }

      // Connect/Pass advance instantly; the swipe mutation removes the card from the
      // cache optimistically and rolls it back if the request fails.
      if (action === 'like' || action === 'pass') {
        advanceDeck(activeCard, action, direction);

        swipeAction
          .mutateAsync({
            card: activeCard,
            cardId: activeCard.id,
            optimistic: true,
            payload: { action, viewer_context: viewerContext },
            targetId: getCardActionTargetId(activeCard),
          })
          .then(
            (swipeResponse) => {
              void presentRemoteMatch(activeCard, action, swipeResponse);
            },
            (error) => {
              logSwipeError(action, activeCard, error);
              // The mutation restored the card to the deck; drop the optimistic history
              // entry so connect/skip counts stay accurate and surface the failure.
              setHistory((current) => current.filter((entry) => entry.card.id !== activeCard.id));

              if (isPhotoRequiredError(error)) {
                askForProfilePhoto();
              } else {
                setActionError(getErrorMessage(error, t('home.deck.swipeError')));
              }
            }
          );

        return;
      }

      // Super Connect can require an upgrade, so keep it blocking and only advance
      // once the backend confirms the action.
      try {
        const swipeResponse = await swipeAction.mutateAsync({
          card: activeCard,
          cardId: activeCard.id,
          optimistic: false,
          payload: { action, viewer_context: viewerContext },
          targetId: getCardActionTargetId(activeCard),
        });

        advanceDeck(activeCard, action, direction);
        await presentRemoteMatch(activeCard, action, swipeResponse);
      } catch (error) {
        logSwipeError(action, activeCard, error);

        if (isPhotoRequiredError(error)) {
          askForProfilePhoto();
        } else if (isSuperLikePremiumRequiredError(error)) {
          await handlePresentConnectXProPaywall();
        } else if (isSuperLikeRequiresBoostError(error)) {
          await maybePresentBoostPaywall();
        } else {
          setActionError(getErrorMessage(error, t('home.deck.swipeError')));
        }

        setIsSubmitting(false);
        resetCardPosition();
      }
    },
    [
      advanceDeck,
      askForProfilePhoto,
      handlePresentConnectXProPaywall,
      isMissingProfilePhoto,
      maybePresentBoostPaywall,
      presentLocalMatch,
      presentRemoteMatch,
      resetCardPosition,
      swipeAction,
      t,
      viewerContext,
    ]
  );

  const handleRewind = React.useCallback(() => {
    if (history.length === 0 || isSubmitting) {
      return;
    }
    const lastEntry = history[history.length - 1];
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);


    setIsSubmitting(true);
    setActionError(null);

    void rewindAction
      .mutateAsync({
        options: {
          mockHistoryEntry: lastEntry,
        },
      })
      .then(async (response) => {
        setHistory((current) => current.slice(0, -1));

        setRestoredCards((current) => [
          response.data.card,
          ...current.filter((card) => card.id !== response.data.card.id),
        ]);
        setActionError(null);
      })
      .catch(async (error) => {
        if (isRewindPremiumRequiredError(error)) {
          if (!supported) {
            setActionError(t('home.deck.rewindNativeError'));
            return;
          }

          try {
            const result = await presentPaywallForOffering(REVENUECAT_OFFERING_IDS.connectXPro);
            const unlockedPro =
              result === PAYWALL_RESULT.PURCHASED ||
              result === PAYWALL_RESULT.RESTORED;

            if (!unlockedPro) {
              setActionError(t('home.deck.rewindProRequired'));
            }
          } catch (paywallError) {
            setActionError(
              getErrorMessage(paywallError, t('home.deck.proUpgradeError'))
            );
          }

          return;
        }

        if (isRewindNotAvailableError(error)) {
          setActionError(getErrorMessage(error, t('home.deck.rewindUnavailable')));
          return;
        }

        setActionError(getErrorMessage(error, t('home.deck.rewindError')));
      })
      .finally(() => {
        setIsSubmitting(false);
      });
  }, [
    history,
    isSubmitting,
    presentPaywallForOffering,
    rewindAction,
    supported,
    t,
  ]);

  const beginSwipe = React.useCallback(
    (direction: SwipeDirection) => {
      if (!currentCardRef.current || isSubmitting) {
        return;
      }

      setIsSubmitting(true);
      setActionError(null);

      const destination = direction === 'right' ? width : -width;

      translateX.value = withTiming(destination * 1.2, { duration: 220 }, (finished) => {
        if (finished) {
          runOnJS(handleSwipeAction)(direction === 'right' ? 'like' : 'pass', direction);
        }
      });
      translateY.value = withTiming(-18, { duration: 220 });
      nextCardScale.value = withTiming(1, { duration: 220 });
    },
    [handleSwipeAction, isSubmitting, nextCardScale, translateX, translateY, width]
  );

  const handleSuperLike = React.useCallback(() => {
    if (!currentCardRef.current || isSubmitting) {
      return;
    }

    setIsSubmitting(true);
    setActionError(null);

    translateX.value = withTiming(0, { duration: 220 });
    translateY.value = withTiming(-height * 0.9, { duration: 220 }, (finished) => {
      if (finished) {
        runOnJS(handleSwipeAction)('super_like');
      }
    });
    nextCardScale.value = withTiming(1, { duration: 220 });
  }, [handleSwipeAction, height, isSubmitting, nextCardScale, translateX, translateY]);

  const handleOpenFilters = React.useCallback(() => {
    setFilterError(null);
    setSheetMode(appliedMode ?? DEFAULT_FILTER_MODE);
    setIsFilterVisible(true);
  }, [appliedMode]);

  const handleCloseFilters = React.useCallback(() => {
    setIsFilterVisible(false);
  }, []);

  const handleResetFilters = React.useCallback(() => {
    setAppliedMode(null);
    setAppliedFilters({});
    setSearchQuery('');
    setShouldIncludeLocationAvailability(false);
    setFilterError(null);
    setSheetMode(DEFAULT_FILTER_MODE);
    setAppliedDiscoveryMode(null);
    setIsFilterVisible(false);
  }, []);

  const handleApplyFilters = React.useCallback(
    async (mode: DiscoveryMode, nextFilters: DiscoveryAppliedFilters, nextSearchQuery = searchQuery) => {
      setIsApplyingFilters(true);

      // A goal of the other side switches the active mode when that side was onboarded
      // before (#156); otherwise the cards answer 409 and the onboarding sheet opens.
      const side = mode === 'finding_cofounder' || mode === 'building_team' ? 'startup' : 'talent';

      if (session?.activeMode && session.activeMode !== side && session.availableModes?.includes(side)) {
        try {
          await switchActiveDiscoverySide(side);
          await refreshSession();
          // Everything but the cards, which reload for the new mode below.
          await queryClient.invalidateQueries({
            predicate: (query) => query.queryKey[0] !== 'discovery',
          });
        } catch (error) {
          setIsApplyingFilters(false);
          if (!handleOnboardingRequired(error)) {
            setFilterError(getErrorMessage(error, t('home.deck.generateCandidatesError')));
          }
          return;
        }
      }

      try {
        const sanitizedNextFilters = sanitizeDiscoveryFilters(
          nextFilters,
          mode === sheetMode ? filterSections : getDiscoveryFilterSections(mode)
        );
        let nextDeviceCoordinates = deviceCoordinates;

        if (!nextDeviceCoordinates) {
          nextDeviceCoordinates = await loadDeviceCoordinates(isRecordValue(sanitizedNextFilters.locationAvailability));
        }

        setShouldIncludeLocationAvailability(isRecordValue(sanitizedNextFilters.locationAvailability));
        setAppliedMode(mode);
        setAppliedFilters(sanitizedNextFilters);
        setSearchQuery(nextSearchQuery.trim().slice(0, 100));
        setSheetMode(mode);
        setAppliedDiscoveryMode(mode);
        setFilterError(null);
        setIsFilterVisible(false);
      } catch (error) {
        setFilterError(getErrorMessage(error, t('home.deck.generateCandidatesError')));
      }
    },
    [
      deviceCoordinates,
      filterSections,
      handleOnboardingRequired,
      loadDeviceCoordinates,
      queryClient,
      refreshSession,
      searchQuery,
      session?.activeMode,
      session?.availableModes,
      sheetMode,
      t,
    ]
  );

  revertModeRef.current = () => {
    const lastLoadedMode = lastLoadedModeRef.current;

    if (lastLoadedMode && lastLoadedMode !== appliedMode) {
      void handleApplyFilters(lastLoadedMode, appliedFilters);
    }
  };

  React.useEffect(() => {
    if (!isApplyingFilters || discoveryQuery.isFetching) {
      return;
    }

    setIsApplyingFilters(false);
  }, [discoveryQuery.isFetching, isApplyingFilters]);

  const handleModeChange = React.useCallback((mode: DiscoveryMode) => {
    setSheetMode(mode);
    setFilterError(null);
  }, []);

  const panGesture = Gesture.Pan()
    .enabled(Boolean(currentItem) && !isSubmitting)
    .activeOffsetX([-12, 12])
    .failOffsetY([-24, 24])
    .onUpdate((event) => {
      translateX.value = event.translationX;
      translateY.value = event.translationY * 0.12;
      nextCardScale.value = interpolate(
        Math.abs(event.translationX),
        [0, SWIPE_THRESHOLD * 1.6],
        [0.96, 1]
      );
    })
    .onEnd((event) => {
      if (event.translationX > SWIPE_THRESHOLD) {
        runOnJS(beginSwipe)('right');
        return;
      }

      if (event.translationX < -SWIPE_THRESHOLD) {
        runOnJS(beginSwipe)('left');
        return;
      }

      runOnJS(resetCardPosition)();
    });

  const topCardStyle = useAnimatedStyle(() => {
    const rotate = `${interpolate(translateX.value, [-width, 0, width], [-10, 0, 10])}deg`;

    return {
      transform: [{ translateX: translateX.value }, { translateY: translateY.value }, { rotate }],
    };
  });

  const nextCardStyle = useAnimatedStyle(() => ({
    transform: [{ translateY: 8 }, { scale: nextCardScale.value }],
  }));

  const passOverlayStyle = useAnimatedStyle(() => ({
    opacity: interpolate(translateX.value, [-SWIPE_THRESHOLD, -32, 0], [1, 0.2, 0], Extrapolation.CLAMP),
    transform: [
      { rotate: '-14deg' },
      { scale: interpolate(translateX.value, [-SWIPE_THRESHOLD, 0], [1, 0.82], Extrapolation.CLAMP) },
    ],
  }));

  const likeOverlayStyle = useAnimatedStyle(() => ({
    opacity: interpolate(translateX.value, [0, 32, SWIPE_THRESHOLD], [0, 0.2, 1], Extrapolation.CLAMP),
    transform: [
      { rotate: '14deg' },
      { scale: interpolate(translateX.value, [0, SWIPE_THRESHOLD], [0.82, 1], Extrapolation.CLAMP) },
    ],
  }));

  const superLikeOverlayStyle = useAnimatedStyle(() => ({
    opacity: interpolate(translateY.value, [0, -24, -120], [0, 0, 1], Extrapolation.CLAMP),
    transform: [
      { translateY: interpolate(translateY.value, [0, -120], [16, 0], Extrapolation.CLAMP) },
      { scale: interpolate(translateY.value, [0, -120], [0.86, 1], Extrapolation.CLAMP) },
    ],
  }));

  const filterSheet = (
    <DiscoveryFilterSheet
      currentMode={sheetMode}
      errorMessage={filterError}
      filterOptionsResponse={matchingFilterOptionsResponse}
      goalOptions={goalOptions}
      hasConnectXPro={hasAdvancedDiscoveryFilters}
      initialAppliedMode={appliedMode}
      initialFilters={appliedFilters}
      initialSearchQuery={searchQuery}
      isApplying={isApplyingFilters}
      isLoadingOptions={isFilterOptionsLoading}
      onApply={handleApplyFilters}
      onClose={handleCloseFilters}
      onModeChange={handleModeChange}
      onReset={handleResetFilters}
      onUpgradePress={() => {
        handleCloseFilters();
        void handlePresentConnectXProPaywall();
      }}
      optionsErrorMessage={filterOptionsErrorMessage}
      sections={filterSections}
      visible={isFilterVisible}
    />
  );

  const filterButton = (
    <Pressable
      accessibilityLabel={t('home.deck.openFiltersAccessibility')}
      className="flex-row items-center gap-2 rounded-full border px-3 py-2"
      onPress={handleOpenFilters}
      style={{
        borderColor:
          appliedFilterCount > 0 || appliedMode
            ? 'rgba(255, 154, 62, 0.38)'
            : 'rgba(152, 162, 179, 0.18)',
      }}>
      <Ionicons
        color={appliedFilterCount > 0 || appliedMode ? '#FF9A3E' : '#D0D5DD'}
        name="options-outline"
        size={16}
      />
      {appliedFilterCount > 0 ? (
        <View
          className="min-w-6 items-center rounded-full px-2 py-0.5"
          style={{ backgroundColor: '#2A2117' }}>
          <AppText className="text-[11px]" tone="signal" variant="code">
            {appliedFilterCount}
          </AppText>
        </View>
      ) : null}
    </Pressable>
  );

  const notificationButton = (
    <Pressable
      accessibilityLabel={t('home.deck.openNotificationsAccessibility')}
      className="relative h-10 w-10 items-center justify-center rounded-full border"
      onPress={() => router.push('/notifications' as never)}
      style={{ borderColor: 'rgba(152, 162, 179, 0.18)' }}>
      <Ionicons
        color={unreadNotificationCount > 0 ? '#FF9A3E' : '#D0D5DD'}
        name="notifications-outline"
        size={19}
      />
      {unreadNotificationCount > 0 ? (
        <View
          className="absolute -right-1 -top-1 min-w-5 items-center rounded-full px-1.5 py-0.5"
          style={{ backgroundColor: '#FF9A3E' }}>
          <AppText
            className="text-[10px] leading-[12px]"
            style={{ color: '#1A120B', fontVariant: ['tabular-nums'] }}
            variant="code">
            {unreadNotificationCount > 99 ? '99+' : unreadNotificationCount}
          </AppText>
        </View>
      ) : null}
    </Pressable>
  );

  const topBarAccessory = (
    <View className="flex-row items-center gap-2">
      {notificationButton}
      {filterButton}
    </View>
  );

  const handleOpenMatchChat = React.useCallback(() => {
    const conversationId = matchState?.conversationId;

    setMatchState(null);

    if (conversationId) {
      router.push(`/chat_demo/${conversationId}` as never);
      return;
    }

    router.push('/chat_demo' as never);
  }, [matchState?.conversationId, router]);

  const handleOpenMatchReport = React.useCallback(() => {
    const matchId = matchState?.matchId;

    setMatchState(null);

    if (!matchId) {
      return;
    }

    router.push(`/match-analysis/${matchId}` as never);
  }, [matchState?.matchId, router]);

  const matchModal = (
    <MatchModal
      card={matchState?.card ?? null}
      onChat={handleOpenMatchChat}
      onClose={() => setMatchState(null)}
      onReport={handleOpenMatchReport}
    />
  );
  const onboardingRequiredSheet = (
    <DiscoveryOnboardingRequiredSheet {...onboardingRequiredSheetProps} />
  );

  // An incomplete profile gets skeleton cards from the backend (profileGate); say why and where to fix it.
  const completenessNotice = profileCompleteness.missingCount > 0 ? (
    <View className="mt-2">
      <ProfileCompletenessCard
        compact
        missingCount={profileCompleteness.missingCount}
        onPress={() => router.push('/profile/edit-answers' as never)}
      />
    </View>
  ) : null;

  if (
    !hasResolvedAuthSessionSetup ||
    (!usingLocalMockCards && isApplyingFilters) ||
    (!currentItem &&
      !usingLocalMockCards &&
      (discoveryQuery.isLoading || discoveryQuery.isRefetching))
  ) {
    return (
      <View className="flex-1">
        <AppTopBar rightAccessory={topBarAccessory} />
        <DiscoveryDeckSkeleton />
        {filterSheet}
        {matchModal}
        {onboardingRequiredSheet}
      </View>
    );
  }

  if (!currentItem) {
    return (
      <View className="flex-1">
        <AppTopBar rightAccessory={topBarAccessory} />
        <ScrollView
          className="flex-1"
          contentContainerClassName="flex-grow justify-center gap-4 px-4 py-8"
          refreshControl={discoveryRefreshControl}>
          {completenessNotice}
          <EmptyState
            connectedCount={connectedCount}
            isFilteredEmpty={Boolean(discoveryQuery.data?.pages.at(-1)?.data.filteredEmpty)}
            isLoadingMore={Boolean(discoveryQuery.hasNextPage && discoveryQuery.isFetchingNextPage)}
            onClearFilters={handleResetFilters}
            onShowMore={includeBelowMinimum ? undefined : () => setIncludeBelowMinimum(true)}
            onStartOver={handleStartOver}
            skippedCount={skippedCount}
          />
        </ScrollView>
        {filterSheet}
        {matchModal}
        {onboardingRequiredSheet}
      </View>
    );
  }

  return (
    <View className="flex-1">
      <AppTopBar rightAccessory={topBarAccessory} />
      <View className="flex-1 px-2 pb-1">
        {completenessNotice}
        {filterError ? (
          <AppCard tone="signal" className="mb-2 gap-2 rounded-[16px] p-3">
            <AppText variant="subtitle">{t('home.deck.discoverySearch')}</AppText>
            <AppText tone="muted">{filterError}</AppText>
          </AppCard>
        ) : null}

        <View className="relative mt-2 flex-1">
          <View className="h-full w-full">
            {nextItem ? (
              <Animated.View
                className="absolute inset-0 overflow-hidden rounded-[24px] border border-border"
                style={[Shadows.card, nextCardStyle, { backgroundColor: '#232323' }]}>
                <DiscoveryCardContent
                  key={nextItem.id}
                  bottomInset={floatingActionsContentPadding}
                  card={nextItem}
                  onPremiumUpgradePress={handlePresentConnectXProPaywall}
                  scrollEnabled={false}
                />
              </Animated.View>
            ) : null}

            <GestureDetector gesture={panGesture}>
              <Animated.View
                className="absolute inset-0 overflow-hidden rounded-[24px] border border-border"
                style={[Shadows.card, topCardStyle, { backgroundColor: '#232323' }]}>
                <DiscoveryCardContent
                  // Remount per card so a new card opens at the top, not at the last card's scroll offset.
                  key={currentItem.id}
                  bottomInset={floatingActionsContentPadding}
                  card={currentItem}
                  onPremiumUpgradePress={handlePresentConnectXProPaywall}
                  refreshControl={discoveryRefreshControl}
                />

                <Animated.View
                  className="absolute inset-x-0 top-[42%] items-center"
                  pointerEvents="none"
                  style={passOverlayStyle}>
                  <View
                    className="rounded-[10px] border-[3px] px-5 py-2.5"
                    style={{
                      backgroundColor: 'rgba(24, 10, 10, 0.72)',
                      borderColor: '#EF4444',
                    }}>
                    <AppText className="text-[34px] leading-[38px]" style={{ color: '#F87171' }} variant="hero">
                      {t('home.deck.passOverlay')}
                    </AppText>
                  </View>
                </Animated.View>

                <Animated.View
                  className="absolute inset-x-0 top-[42%] items-center"
                  pointerEvents="none"
                  style={likeOverlayStyle}>
                  <View
                    className="rounded-[10px] border-[3px] px-5 py-2.5"
                    style={{
                      backgroundColor: 'rgba(5, 24, 17, 0.72)',
                      borderColor: '#10B981',
                    }}>
                    <AppText className="text-[34px] leading-[38px]" style={{ color: '#34D399' }} variant="hero">
                      {t('home.deck.connectOverlay')}
                    </AppText>
                  </View>
                </Animated.View>

                <Animated.View
                  className="absolute inset-x-0 top-[42%] items-center"
                  pointerEvents="none"
                  style={superLikeOverlayStyle}>
                  <View
                    className="rounded-[10px] border-[3px] px-5 py-2.5"
                    style={{
                      backgroundColor: 'rgba(31, 20, 5, 0.74)',
                      borderColor: '#FF9A3E',
                    }}>
                    <AppText
                      align="center"
                      className="text-[30px] leading-[34px]"
                      style={{ color: '#FFCD38' }}
                      variant="hero">
                      {t('home.deck.superConnectOverlay')}
                    </AppText>
                  </View>
                </Animated.View>
              </Animated.View>
            </GestureDetector>
          </View>

          <View
            className="absolute inset-x-0 z-10 items-center"
            pointerEvents="box-none"
            style={{ bottom: 5 }}>
            <View
              className="flex-row items-center justify-center gap-5 rounded-full px-6 py-3"
              style={{
                backgroundColor: 'rgba(30, 30, 30, 1)',
                borderColor: 'rgba(255, 255, 255, 0.08)',
                borderWidth: 1,
              }}>
              <DeckActionButton
                color="#EF4444"
                disabled={isSubmitting}
                icon="close"
                label={t('home.deck.actionSkip')}
                onPress={() => beginSwipe('left')}
                size="medium"
              />
              <DeckActionButton
                color="#FFCD38"
                disabled={history.length === 0 || isSubmitting}
                icon="arrow-undo"
                label={t('home.deck.actionRewind')}
                onPress={handleRewind}
                size="small"
              />
              <DeckActionButton
                color="#FF9A3E"
                disabled={isSubmitting}
                icon="flash"
                label={t('home.deck.actionSuperConnect')}
                onPress={handleSuperLike}
                size="medium"
              />
              <DeckActionButton
                color="#10B981"
                disabled={isSubmitting}
                icon="checkmark"
                label={t('home.deck.actionConnect')}
                onPress={() => beginSwipe('right')}
                size="medium"
              />
            </View>
          </View>
        </View>

        {actionError ? (
          <AppCard
            className="mt-3 rounded-[18px] border-[#6D3A32] bg-[#332320] px-4 py-3"
            style={{ shadowColor: 'transparent' }}>
            <AppText className="text-[#F7DDD8]" variant="bodyStrong">
              {t('home.deck.discoveryActionFailed')}
            </AppText>
            <AppText className="mt-1 text-[#D9A49C]">{actionError}</AppText>
          </AppCard>
        ) : null}

        {Boolean(discoveryQuery.hasNextPage && discoveryQuery.isFetchingNextPage) ? (
          <AppText align="center" className="text-[10px]" tone="muted" variant="code">
            {t('home.deck.loadingMoreCards')}
          </AppText>
        ) : null}

        {filterSheet}
      </View>
      {matchModal}
      {onboardingRequiredSheet}
    </View>
  );
}
