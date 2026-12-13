import { Ionicons } from '@expo/vector-icons';
import { Image } from 'expo-image';
import { Stack, useRouter } from 'expo-router';
import React from 'react';
import {
  Linking,
  Pressable,
  RefreshControl,
  ScrollView,
  useWindowDimensions,
  View,
} from 'react-native';

import { useAuthContext } from '@features/auth/store/auth-provider';
import { useViewerContext } from '@features/home/hooks/use-viewer-context';
import { AppButton, AppCard, AppText, AppTopBar, showAlert } from '@shared/components';
import { useTranslation } from '@shared/localization';
import { requireLinkedInRecovery } from '@shared/services/linkedin-recovery-store';

import { useProfileCompleteness } from '../hooks/use-onboarding-answers';
import { useMyProfile, useUserProfile } from '../hooks/use-profile';
import type {
  MyProfileData,
  MyProfileResponse,
  ProfileAboutKind,
  ProfileBadge,
  ProfileEducationItem,
  ProfileExperienceItem,
  ProfileNamedItem,
  ProfileStats,
  ProfileTalentData,
  UserProfileData,
} from '../types/profile.types';
import { ProfileCompletenessCard } from './profile-completeness-card';
import { ProfileSkeleton } from './profile-skeleton';

const BADGE_ICON_BY_ID: Record<string, keyof typeof Ionicons.glyphMap> = {
  'startup-founder': 'rocket-outline',
  'top-builder': 'star-outline',
  'open-source': 'shield-outline',
};

const HIGHLIGHT_ICONS: (keyof typeof Ionicons.glyphMap)[] = [
  'briefcase-outline',
  'school-outline',
  'globe-outline',
  'sparkles-outline',
];

const SURFACE_COLOR = '#2C2C2C';
const SURFACE_MUTED = '#252525';
const SURFACE_RAISED = '#343434';
const BORDER_COLOR = 'rgba(255, 255, 255, 0.08)';
const ACCENT = '#F59E0B';
const ACCENT_BORDER = 'rgba(245, 158, 11, 0.28)';
const ACCENT_SOFT_BG = '#2A2117';
const DANGER = '#FF5A67';
const DANGER_BORDER = 'rgba(255, 90, 103, 0.2)';

function hasUsableProfile(response?: MyProfileResponse): response is MyProfileResponse {
  return typeof response?.data?.talent?.name === 'string' && response.data.talent.name.length > 0;
}

function getInitials(value: string) {
  return value
    .split(' ')
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase() ?? '')
    .join('');
}

function getImageUri(value: unknown) {
  if (typeof value !== 'string') {
    return null;
  }

  return value.trim() || null;
}

type TFunction = ReturnType<typeof useTranslation>;

function getAboutSectionDescription(kind: ProfileAboutKind, t: TFunction) {
  if (kind === 'personalDescription') {
    return t('profile.aboutPersonalDescription');
  }

  return t('profile.aboutBuildingDescription');
}

function SectionHeader({
  eyebrow,
  icon,
  title,
  description,
}: {
  eyebrow?: string;
  icon: keyof typeof Ionicons.glyphMap;
  title: string;
  description?: string;
}) {
  return (
    <View className="gap-1.5">
      {eyebrow ? (
        <AppText className="text-[11px] tracking-[1.2px]" tone="muted" variant="label">
          {eyebrow}
        </AppText>
      ) : null}
      <View className="flex-row items-center gap-2">
        <View
          className="h-8 w-8 items-center justify-center rounded-full border"
          style={{ backgroundColor: ACCENT_SOFT_BG, borderColor: ACCENT_BORDER }}>
          <Ionicons color={ACCENT} name={icon} size={16} />
        </View>
        <View className="flex-1 gap-0.5">
          <AppText className="text-[17px] leading-[22px]" variant="subtitle">
            {title}
          </AppText>
          {description ? (
            <AppText className="text-[13px] leading-5" tone="muted">
              {description}
            </AppText>
          ) : null}
        </View>
      </View>
    </View>
  );
}

function SectionCard({
  children,
  className,
}: {
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <AppCard
      className={className ?? 'gap-4 rounded-[24px] px-4 py-4'}
      style={{ backgroundColor: SURFACE_COLOR, borderColor: BORDER_COLOR }}
    >
      {children}
    </AppCard>
  );
}

function BadgePill({ badge }: { badge: ProfileBadge }) {
  return (
    <View
      className="flex-row items-center gap-1.5 rounded-full border px-3 py-1.5"
      style={{ backgroundColor: ACCENT_SOFT_BG, borderColor: ACCENT_BORDER }}
    >
      <Ionicons color={ACCENT} name={BADGE_ICON_BY_ID[badge.id] ?? 'sparkles-outline'} size={12} />
      <AppText className="text-[12px]" tone="signal" variant="bodyStrong">
        {badge.label}
      </AppText>
    </View>
  );
}

function NamedItemList({
  items,
  tone = 'signal',
}: {
  items: ProfileNamedItem[];
  tone?: 'signal' | 'warning';
}) {
  const borderColor =
    tone === 'warning' ? 'rgba(245, 208, 84, 0.28)' : 'rgba(245, 158, 11, 0.2)';
  const backgroundColor = tone === 'warning' ? '#302712' : '#272015';
  const textColor = tone === 'warning' ? '#F4D03F' : '#F5C062';

  return (
    <View className="flex-row flex-wrap gap-2">
      {items.map((item) => (
        <View
          key={item.id}
          className="rounded-full border px-3 py-2"
          style={{ backgroundColor, borderColor }}
        >
          <AppText className="text-[12px] leading-4" style={{ color: textColor }}>
            {item.name}
          </AppText>
        </View>
      ))}
    </View>
  );
}

function StartupProfileCard({
  onEdit,
  startup,
}: {
  onEdit: () => void;
  startup: NonNullable<MyProfileData['startup']>;
}) {
  const t = useTranslation();
  const visionItems = [
    { icon: 'alert-circle-outline' as const, label: t('profile.problem'), value: startup.vision?.problem },
    { icon: 'bulb-outline' as const, label: t('profile.solution'), value: startup.vision?.solution },
    { icon: 'person-circle-outline' as const, label: t('profile.targetUsers'), value: startup.vision?.targetUsers },
  ].filter((item) => item.value?.trim());

  return (
    <SectionCard className="gap-5 rounded-[24px] px-4 py-4">
      <View className="flex-row items-start gap-3">
        <View
          className="h-10 w-10 items-center justify-center rounded-full border"
          style={{ backgroundColor: ACCENT_SOFT_BG, borderColor: ACCENT_BORDER }}
        >
          <Ionicons color={ACCENT} name="rocket-outline" size={18} />
        </View>

        <View className="min-w-0 flex-1 gap-1">
          <View className="flex-row flex-wrap items-center gap-2">
            <AppText className="text-[11px] tracking-[1.2px]" tone="muted" variant="label">
              {t('profile.startup')}
            </AppText>
            <View
              className="rounded-full border px-2.5 py-1"
              style={{ backgroundColor: ACCENT_SOFT_BG, borderColor: ACCENT_BORDER }}
            >
              <AppText className="text-[11px]" tone="signal" variant="bodyStrong">
                {startup.stage.label}
              </AppText>
            </View>
          </View>
          <AppText className="text-[18px] leading-6" variant="subtitle">
            {startup.name}
          </AppText>
          <AppText className="text-[14px] leading-5" tone="muted">
            {startup.tagline}
          </AppText>
        </View>
      </View>

      {startup.industries.length ? (
        <View className="gap-2.5">
          <AppText className="text-[11px] tracking-[1px]" tone="muted" variant="label">
            {t('profile.industries')}
          </AppText>
          <NamedItemList items={startup.industries} />
        </View>
      ) : null}

      {visionItems.length ? (
        <View className="gap-2.5">
          <AppText className="text-[11px] tracking-[1px]" tone="muted" variant="label">
            {t('profile.vision')}
          </AppText>
          <View className="gap-2">
            {visionItems.map((item) => (
              <View
                key={item.label}
                className="gap-1.5 rounded-[16px] border px-3.5 py-3"
                style={{ backgroundColor: SURFACE_MUTED, borderColor: BORDER_COLOR }}>
                <View className="flex-row items-center gap-1.5">
                  <Ionicons color={ACCENT} name={item.icon} size={14} />
                  <AppText className="text-[12px]" tone="signal" variant="bodyStrong">
                    {item.label}
                  </AppText>
                </View>
                <AppText className="text-[13px] leading-5" tone="muted">
                  {item.value}
                </AppText>
              </View>
            ))}
          </View>
        </View>
      ) : null}

      {startup.links.length ? (
        <View className="gap-2.5">
          <AppText className="text-[11px] tracking-[1px]" tone="muted" variant="label">
            {t('profile.links')}
          </AppText>
          <View className="gap-2">
            {startup.links.map((link) => (
              <Pressable
                key={`${link.label}-${link.url}`}
                className="min-h-[52px] flex-row items-center gap-3 rounded-[16px] border px-3 active:opacity-80"
                onPress={() => Linking.openURL(link.url)}
                style={{ backgroundColor: SURFACE_MUTED, borderColor: BORDER_COLOR }}
              >
                <View
                  className="h-8 w-8 items-center justify-center rounded-full"
                  style={{ backgroundColor: ACCENT_SOFT_BG }}
                >
                  <Ionicons color={ACCENT} name="link-outline" size={15} />
                </View>
                <View className="min-w-0 flex-1">
                  <AppText className="text-[13px]" variant="bodyStrong">
                    {link.label}
                  </AppText>
                  <AppText className="text-[12px] leading-4" numberOfLines={1} tone="muted">
                    {link.url}
                  </AppText>
                </View>
                <Ionicons color="rgba(255,255,255,0.45)" name="open-outline" size={15} />
              </Pressable>
            ))}
          </View>
        </View>
      ) : null}

      <Pressable
        className="min-h-10 flex-row items-center justify-center gap-1.5 rounded-full border px-4 active:opacity-80"
        onPress={onEdit}
        style={{ backgroundColor: SURFACE_RAISED, borderColor: BORDER_COLOR }}
      >
        <Ionicons color={ACCENT} name="create-outline" size={15} />
        <AppText className="text-[13px]" variant="bodyStrong">
          {t('profile.editStartup')}
        </AppText>
      </Pressable>
    </SectionCard>
  );
}

function ProfileHero({
  onEdit,
  profile,
}: {
  onEdit?: () => void;
  profile: ProfileTalentData;
}) {
  const t = useTranslation();
  const initials = getInitials(profile.name);
  const photoUri = getImageUri(profile.photoUrl);

  return (
    <AppCard
      className="gap-4 rounded-[28px] px-4 py-4"
      style={{
        backgroundColor: '#2B2A28',
        borderColor: 'rgba(245, 158, 11, 0.18)',
      }}
    >
      <View className="flex-row items-center gap-4">
        {photoUri ? (
          <Image
            contentFit="cover"
            source={{ uri: photoUri }}
            style={{
              borderColor: 'rgba(245, 158, 11, 0.85)',
              borderRadius: 999,
              borderWidth: 3,
              height: 76,
              width: 76,
            }}
          />
        ) : (
          <View
            className="items-center justify-center rounded-full"
            style={{
              backgroundColor: ACCENT,
              borderColor: 'rgba(255, 216, 128, 0.4)',
              borderWidth: 3,
              height: 76,
              width: 76,
            }}
          >
            <AppText className="text-[24px] leading-[28px]" tone="inverse" variant="title">
              {initials}
            </AppText>
          </View>
        )}

        <View className="min-w-0 flex-1 gap-3">
          <View className="flex-row items-start gap-3">
            <View className="min-w-0 flex-1 gap-1">
              <AppText className="text-[25px] leading-[30px]" numberOfLines={2} variant="title">
                {profile.name}
              </AppText>
              <AppText className="text-[14px] leading-5" numberOfLines={1} tone="muted">
                {profile.headline}
              </AppText>
            </View>

{onEdit ? (
            <Pressable
              className="min-h-10 flex-row items-center justify-center gap-1.5 rounded-full border px-3 active:opacity-80"
              onPress={onEdit}
              style={{ backgroundColor: SURFACE_RAISED, borderColor: BORDER_COLOR }}
            >
              <Ionicons color={ACCENT} name="create-outline" size={15} />
              <AppText className="text-[13px]" variant="bodyStrong">
                {t('profile.edit')}
              </AppText>
            </Pressable>
            ) : null}
          </View>

          <View className="flex-row flex-wrap items-center gap-2">
            <View
              className="flex-row items-center gap-1.5 rounded-full border px-3 py-1.5"
              style={{ backgroundColor: SURFACE_MUTED, borderColor: BORDER_COLOR }}
            >
              <Ionicons color={ACCENT} name="location-outline" size={13} />
              <AppText className="max-w-[170px] text-[12px]" numberOfLines={1} tone="default">
                {profile.location.display}
              </AppText>
            </View>

            {profile.badges.map((badge) => (
              <BadgePill key={badge.id} badge={badge} />
            ))}
          </View>
        </View>
      </View>
    </AppCard>
  );
}

function StatsOverview({
  stats,
}: {
  stats: ProfileStats;
}) {
  const t = useTranslation();
  const entries = [
    { label: t('profile.statConnections'), value: stats.connections },
    { label: t('profile.statTeamsJoined'), value: stats.teamsJoined },
    { label: t('profile.statMatches'), value: stats.matches },
  ];

  return (
    <SectionCard className="gap-4 rounded-[24px] px-4 py-4">
      <SectionHeader
        eyebrow={t('profile.snapshot')}
        icon="bar-chart-outline"
        title={t('profile.snapshotTitle')}
      />

      <View
        className="flex-row rounded-[20px] border"
        style={{ backgroundColor: SURFACE_MUTED, borderColor: BORDER_COLOR }}
      >
        {entries.map((entry, index) => (
          <React.Fragment key={entry.label}>
            {index > 0 ? (
              <View
                className="my-4 w-px"
                style={{ backgroundColor: 'rgba(255, 255, 255, 0.08)' }}
              />
            ) : null}
            <View className="flex-1 items-center px-2 py-4">
              <AppText
                align="center"
                className="text-[30px] leading-[34px]"
                variant="title"
                style={{ fontVariant: ['tabular-nums'] }}
              >
                {entry.value}
              </AppText>
              <AppText
                align="center"
                className="mt-1 text-[11px] leading-4 normal-case tracking-[0.3px]"
                tone="muted"
                variant="label"
              >
                {entry.label}
              </AppText>
            </View>
          </React.Fragment>
        ))}
      </View>
    </SectionCard>
  );
}

function HighlightList({ items }: { items: string[] }) {
  return (
    <View className="gap-3">
      {items.map((item, index) => (
        <View
          key={item}
          className="flex-row items-center gap-3 rounded-[18px] border px-3.5 py-3"
          style={{ backgroundColor: SURFACE_MUTED, borderColor: BORDER_COLOR }}
        >
          <View
            className="h-9 w-9 items-center justify-center rounded-full border"
            style={{ backgroundColor: ACCENT_SOFT_BG, borderColor: ACCENT_BORDER }}
          >
            <Ionicons
              color={ACCENT}
              name={HIGHLIGHT_ICONS[index] ?? 'ellipse-outline'}
              size={16}
            />
          </View>
          <AppText className="flex-1 text-[14px] leading-5">{item}</AppText>
        </View>
      ))}
    </View>
  );
}

type ProfileDetailTab = 'experience' | 'education';

function getExperienceKey(item: ProfileExperienceItem, index: number) {
  return item.id ?? `${item.title}-${item.organization}-${item.period ?? index}`;
}

function getEducationKey(item: ProfileEducationItem, index: number) {
  return item.id ?? `${item.degree}-${item.school}-${item.period ?? index}`;
}

function ProfileDetailTabButton({
  active,
  label,
  onPress,
}: {
  active: boolean;
  label: string;
  onPress: () => void;
}) {
  return (
    <Pressable
      className="min-h-10 flex-1 items-center justify-center rounded-[14px] px-3 active:opacity-80"
      onPress={onPress}
      style={{
        backgroundColor: active ? ACCENT_SOFT_BG : 'transparent',
        borderColor: active ? ACCENT_BORDER : 'transparent',
        borderWidth: 1,
      }}
    >
      <AppText className="text-[13px]" tone={active ? 'signal' : 'muted'} variant="bodyStrong">
        {label}
      </AppText>
    </Pressable>
  );
}

function ExperienceRow({ item }: { item: ProfileExperienceItem }) {
  const companyLogoUri = getImageUri(item.companyLogo);

  return (
    <View
      className="rounded-[16px] border border-l-[2.5px] p-4"
      style={{
        backgroundColor: SURFACE_MUTED,
        borderColor: 'rgba(255,255,255,0.1)',
        borderLeftColor: ACCENT,
      }}
    >
      <View className="flex-row gap-3.5">
        {companyLogoUri ? (
          <View className="h-11 w-11 overflow-hidden rounded-[12px] border border-white/10 bg-white">
            <Image
              contentFit="contain"
              source={{ uri: companyLogoUri }}
              style={{ height: '100%', width: '100%' }}
            />
          </View>
        ) : (
          <View
            className="h-11 w-11 items-center justify-center rounded-[12px] border"
            style={{ backgroundColor: ACCENT_SOFT_BG, borderColor: ACCENT_BORDER }}
          >
            <Ionicons color={ACCENT} name="briefcase-outline" size={20} />
          </View>
        )}

        <View className="min-w-0 flex-1 gap-1.5">
          <AppText className="text-[16px]" numberOfLines={2} variant="title">
            {item.title}
          </AppText>
          {item.organization || item.period ? (
            <AppText className="text-[13px]" numberOfLines={2} style={{ color: ACCENT }}>
              {[item.organization, item.period].filter(Boolean).join(' · ')}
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
    </View>
  );
}

function EducationRow({ item }: { item: ProfileEducationItem }) {
  const schoolLogoUri = getImageUri(item.schoolLogo);

  return (
    <View
      className="flex-row items-center gap-3.5 rounded-[16px] border p-4"
      style={{ backgroundColor: SURFACE_MUTED, borderColor: 'rgba(255,255,255,0.1)' }}
    >
      {schoolLogoUri ? (
        <View className="h-11 w-11 overflow-hidden rounded-[12px] border border-white/10 bg-white">
          <Image
            contentFit="contain"
            source={{ uri: schoolLogoUri }}
            style={{ height: '100%', width: '100%' }}
          />
        </View>
      ) : (
        <View
          className="h-11 w-11 items-center justify-center rounded-[12px] border"
          style={{ backgroundColor: '#302712', borderColor: 'rgba(245, 208, 84, 0.28)' }}
        >
          <Ionicons color="#F4D03F" name="school-outline" size={22} />
        </View>
      )}

      <View className="min-w-0 flex-1 gap-0.5">
        <AppText className="text-[16px]" numberOfLines={2} variant="title">
          {item.degree}
        </AppText>
        <AppText className="text-[13px]" numberOfLines={2} style={{ color: '#F4D03F' }}>
          {[item.school, item.field].filter(Boolean).join(' · ')}
        </AppText>
        {item.period ? (
          <AppText className="text-[12px]" numberOfLines={1} tone="muted">
            {item.period}
          </AppText>
        ) : null}
      </View>
    </View>
  );
}

function EmptyDetailTab({ label }: { label: string }) {
  const t = useTranslation();

  return (
    <View
      className="items-center gap-2 rounded-[16px] border px-4 py-6"
      style={{ backgroundColor: SURFACE_MUTED, borderColor: BORDER_COLOR }}
    >
      <Ionicons color="#667085" name="file-tray-outline" size={24} />
      <AppText align="center" className="text-[13px]" tone="muted">
        {t('profile.emptyDetail', { label: label.toLowerCase() })}
      </AppText>
    </View>
  );
}

function ExperienceEducationTabs({
  education,
  experience,
}: {
  education: ProfileEducationItem[];
  experience: ProfileExperienceItem[];
}) {
  const t = useTranslation();
  const [activeTab, setActiveTab] = React.useState<ProfileDetailTab>(
    experience.length > 0 ? 'experience' : 'education'
  );

  React.useEffect(() => {
    if (activeTab === 'experience' && experience.length === 0 && education.length > 0) {
      setActiveTab('education');
    }
  }, [activeTab, education.length, experience.length]);

  return (
    <SectionCard className="gap-4 rounded-[24px] px-4 py-4">
      <SectionHeader
        description={t('profile.backgroundDescription')}
        eyebrow={t('profile.background')}
        icon="briefcase-outline"
        title={t('profile.backgroundTitle')}
      />

      <View
        className="flex-row rounded-[18px] border p-1"
        style={{ backgroundColor: SURFACE_MUTED, borderColor: BORDER_COLOR }}
      >
        <ProfileDetailTabButton
          active={activeTab === 'experience'}
          label={t('profile.experience')}
          onPress={() => setActiveTab('experience')}
        />
        <ProfileDetailTabButton
          active={activeTab === 'education'}
          label={t('profile.education')}
          onPress={() => setActiveTab('education')}
        />
      </View>

      <View className="gap-3">
        {activeTab === 'experience' ? (
          experience.length ? (
            experience.map((item, index) => <ExperienceRow key={getExperienceKey(item, index)} item={item} />)
          ) : (
            <EmptyDetailTab label={t('profile.experience')} />
          )
        ) : education.length ? (
          education.map((item, index) => <EducationRow key={getEducationKey(item, index)} item={item} />)
        ) : (
          <EmptyDetailTab label={t('profile.education')} />
        )}
      </View>
    </SectionCard>
  );
}

function BottomSignOut({ onPress }: { onPress: () => void }) {
  const t = useTranslation();

  return (
    <View className="gap-3 px-1 pt-2">
      <AppText className="text-[11px] tracking-[1px]" tone="muted" variant="label">
        {t('profile.account')}
      </AppText>
      <Pressable
        className="flex-row items-center justify-center gap-2 rounded-[18px] border px-4 py-4"
        // Signing back in needs an email code, so confirm first (QA error-prevention note).
        onPress={() =>
          showAlert(t('profile.signOutConfirm.title'), t('profile.signOutConfirm.message'), [
            { style: 'cancel', text: t('profile.signOutConfirm.cancel') },
            { onPress, style: 'destructive', text: t('profile.signOutConfirm.confirm') },
          ])
        }
        style={{ backgroundColor: '#1C1C21', borderColor: DANGER_BORDER }}
      >
        <Ionicons color={DANGER} name="log-out-outline" size={20} />
        <AppText className="text-[15px] font-semibold" style={{ color: DANGER }}>
          {t('profile.signOut')}
        </AppText>
      </Pressable>
    </View>
  );
}

export function ProfileScreen() {
  const router = useRouter();
  const t = useTranslation();
  const { width } = useWindowDimensions();
  const { signOut } = useAuthContext();
  const myProfileQuery = useMyProfile();
  const viewerContext = useViewerContext();
  const myProfileResponse = myProfileQuery.data;
  const completeness = useProfileCompleteness();
  const shouldShowProfileError =
    myProfileQuery.isError ||
    (myProfileQuery.isSuccess && !hasUsableProfile(myProfileResponse));
  const shouldStackPanels = width < 390;
  const topBarAccessory = (
    <Pressable
      accessibilityLabel="Open profile settings"
      className="h-10 w-10 items-center justify-center rounded-full border active:opacity-80"
      hitSlop={10}
      onPress={() => router.push('/profile/settings' as never)}
      style={{ backgroundColor: SURFACE_RAISED, borderColor: BORDER_COLOR }}
    >
      <Ionicons color={ACCENT} name="settings-outline" size={19} />
    </Pressable>
  );

  if (shouldShowProfileError) {
    return (
      <>
        <Stack.Screen options={{ headerShown: false, title: '' }} />
        <View className="flex-1" style={{ backgroundColor: '#262626' }}>
          <AppTopBar rightAccessory={topBarAccessory} />
          <ScrollView
            className="flex-1"
            contentContainerClassName="px-3.5 pt-3 pb-20"
            contentInsetAdjustmentBehavior="automatic"
            refreshControl={
              <RefreshControl
                onRefresh={myProfileQuery.refetch}
                refreshing={myProfileQuery.isRefetching}
                tintColor={ACCENT}
              />
            }>
            <AppCard className="gap-4">
              <View className="flex-row items-center gap-3">
                <Ionicons color={ACCENT} name="alert-circle-outline" size={24} />
                <AppText variant="subtitle">{t('profile.loadErrorTitle')}</AppText>
              </View>
              <AppText tone="muted">
                {t('profile.loadErrorDetail')}
              </AppText>
              <AppButton
                label={myProfileQuery.isRefetching ? t('profile.refreshing') : t('profile.tryAgain')}
                onPress={() => {
                  void myProfileQuery.refetch();
                }}
                variant="secondary"
              />
            </AppCard>
          </ScrollView>
        </View>
      </>
    );
  }

  if (!hasUsableProfile(myProfileResponse)) {
    return (
      <>
        <Stack.Screen options={{ headerShown: false, title: '' }} />
        <View className="flex-1" style={{ backgroundColor: '#262626' }}>
          <AppTopBar rightAccessory={topBarAccessory} />
          <ProfileSkeleton
            refreshControl={
              <RefreshControl
                onRefresh={myProfileQuery.refetch}
                refreshing={myProfileQuery.isRefetching}
                tintColor={ACCENT}
              />
            }
            shouldStackPanels={shouldStackPanels}
          />
        </View>
      </>
    );
  }

  const profile = myProfileResponse.data;
  const talent = profile.talent;
  const ownedStartup = profile.startup;
  const startup = viewerContext === 'startup' ? ownedStartup : null;
  const isStartupViewer = Boolean(startup);
  const sections = startup?.sections ?? talent.sections;
  const aboutSection = sections.about;
  const personalitySection = talent.sections.personalityAndHobbies;
  const skillsSection = sections.skills;
  const interestsSection = sections.interests;
  const experienceItems = talent.sections.experience?.items ?? [];
  const educationItems = talent.sections.education?.items ?? [];
  const highlightsSection = sections.highlights;
  const shouldShowBackgroundTabs =
    !isStartupViewer && (experienceItems.length > 0 || educationItems.length > 0);
  return (
    <>
      <Stack.Screen options={{ headerShown: false, title: '' }} />
      <View className="flex-1" style={{ backgroundColor: '#262626' }}>
        <AppTopBar rightAccessory={topBarAccessory} />
        <ScrollView
            className="flex-1"
            contentContainerClassName="gap-5 px-3.5 pt-3 pb-20"
            contentInsetAdjustmentBehavior="automatic"
            refreshControl={
              <RefreshControl
                onRefresh={myProfileQuery.refetch}
                refreshing={myProfileQuery.isRefetching}
                tintColor={ACCENT}
              />
            }
          >
              <ProfileHero
                onEdit={() => router.push('/profile/edit' as never)}
                profile={talent}
              />

            <ProfileCompletenessCard
              {...completeness}
              onPress={() => router.push('/profile/edit-answers' as never)}
            />

            {profile.linkedinSync == null ? (
              <Pressable
                className="flex-row items-center gap-3 rounded-[20px] border px-4 py-4 active:opacity-90"
                onPress={() => requireLinkedInRecovery({ optional: true })}
                style={{ backgroundColor: SURFACE_RAISED, borderColor: BORDER_COLOR }}>
                <Ionicons color="#0A66C2" name="logo-linkedin" size={24} />
                <View className="min-w-0 flex-1">
                  <AppText className="text-[15px]" variant="bodyStrong">
                    {t('profile.linkedinRecommendTitle')}
                  </AppText>
                  <AppText className="text-[13px] leading-5" tone="muted">
                    {t('profile.linkedinRecommendHint')}
                  </AppText>
                </View>
                <Ionicons color={ACCENT} name="chevron-forward" size={18} />
              </Pressable>
            ) : null}

            <Pressable
              className="flex-row items-center gap-3 rounded-[20px] border px-4 py-3.5 active:opacity-90"
              onPress={() => router.push('/profile/edit-answers' as never)}
              style={{ backgroundColor: SURFACE_RAISED, borderColor: BORDER_COLOR }}>
              <Ionicons color={ACCENT} name="create-outline" size={20} />
              <AppText className="min-w-0 flex-1 text-[15px]" variant="bodyStrong">
                {t('profile.answers.open')}
              </AppText>
              <Ionicons color={ACCENT} name="chevron-forward" size={18} />
            </Pressable>

            <StatsOverview stats={profile.stats} />

            {ownedStartup ? (
              <StartupProfileCard
                onEdit={() => router.push('/profile/edit-startup' as never)}
                startup={ownedStartup}
              />
            ) : null}

            {aboutSection ? (
              <SectionCard>
                <SectionHeader
                  description={getAboutSectionDescription(aboutSection.kind, t)}
                  eyebrow={t('profile.about')}
                  icon="bulb-outline"
                  title={aboutSection.title}
                />
                <AppText className="text-[15px] leading-7" selectable tone="muted">
                  {aboutSection.value}
                </AppText>
              </SectionCard>
            ) : null}

            {!isStartupViewer && personalitySection?.items?.length ? (
              <SectionCard>
                <SectionHeader
                  description={t('profile.personalityDescription')}
                  eyebrow={t('profile.personality')}
                  icon="flash-outline"
                  title={personalitySection.title}
                />
                <NamedItemList items={personalitySection.items} />
              </SectionCard>
            ) : null}

            {skillsSection?.items?.length || interestsSection?.items?.length ? (
              <View className={shouldStackPanels ? 'gap-3' : 'flex-row gap-3'}>
                {skillsSection?.items?.length ? (
                  <SectionCard className="min-h-[170px] flex-1 gap-4 rounded-[24px] px-4 py-4">
                    <SectionHeader
                      eyebrow={t('profile.expertise')}
                      icon="construct-outline"
                      title={skillsSection.title}
                    />
                    <NamedItemList items={skillsSection.items} tone="warning" />
                  </SectionCard>
                ) : null}

                {interestsSection?.items?.length ? (
                  <SectionCard className="min-h-[170px] flex-1 gap-4 rounded-[24px] px-4 py-4">
                    <SectionHeader
                      eyebrow={t('profile.focus')}
                      icon="compass-outline"
                      title={interestsSection.title}
                    />
                    <NamedItemList items={interestsSection.items} />
                  </SectionCard>
                ) : null}
              </View>
            ) : null}

            {shouldShowBackgroundTabs ? (
              <ExperienceEducationTabs education={educationItems} experience={experienceItems} />
            ) : null}

            {highlightsSection?.items?.length ? (
              <SectionCard>
                <SectionHeader
                  description={t('profile.highlightsDescription')}
                  eyebrow={t('profile.highlights')}
                  icon="sparkles-outline"
                  title={t('profile.highlightsTitle')}
                />
                <HighlightList items={highlightsSection.items} />
              </SectionCard>
            ) : null}

            <BottomSignOut onPress={() => signOut()} />
          </ScrollView>
      </View>
    </>
  );
}

// Another person's profile, opened from Matches. Read only: no edit, completeness or settings.
function UserStartupCard({ startup }: { startup: NonNullable<UserProfileData['startup']> }) {
  const t = useTranslation();

  return (
    <SectionCard>
      <SectionHeader eyebrow={t('profile.startup')} icon="rocket-outline" title={startup.name} />
      {startup.tagline ? (
        <AppText className="text-[15px] leading-6" tone="muted">
          {startup.tagline}
        </AppText>
      ) : null}
      {startup.stage?.label ? <NamedItemList items={[{ id: startup.stage.value, name: startup.stage.label }]} tone="warning" /> : null}
      {startup.industries?.length ? <NamedItemList items={startup.industries} /> : null}
      {startup.links?.map((link) => (
        <Pressable
          className="flex-row items-center gap-3 rounded-[16px] border px-3 py-3 active:opacity-80"
          key={link.url}
          onPress={() => void Linking.openURL(link.url).catch(() => undefined)}
          style={{ backgroundColor: SURFACE_MUTED, borderColor: BORDER_COLOR }}>
          <AppText className="min-w-0 flex-1 text-[14px]" numberOfLines={1} variant="bodyStrong">
            {link.label}
          </AppText>
          <Ionicons color="rgba(255,255,255,0.45)" name="open-outline" size={15} />
        </Pressable>
      ))}
    </SectionCard>
  );
}

export function UserProfileScreen({ userId }: { userId: string }) {
  const router = useRouter();
  const t = useTranslation();
  const { width } = useWindowDimensions();
  const query = useUserProfile(userId);
  const profile = query.data?.data;
  const shouldStackPanels = width < 390;
  const backButton = (
    <Pressable
      accessibilityLabel={t('common.back')}
      className="h-10 w-10 items-center justify-center rounded-full border active:opacity-80"
      hitSlop={10}
      onPress={() => router.back()}
      style={{ backgroundColor: SURFACE_RAISED, borderColor: BORDER_COLOR }}>
      <Ionicons color={ACCENT} name="close" size={20} />
    </Pressable>
  );
  const refreshControl = (
    <RefreshControl onRefresh={query.refetch} refreshing={query.isRefetching} tintColor={ACCENT} />
  );

  if (!profile?.name) {
    return (
      <>
        <Stack.Screen options={{ headerShown: false, title: '' }} />
        <View className="flex-1" style={{ backgroundColor: '#262626' }}>
          <AppTopBar rightAccessory={backButton} />
          {query.isError ? (
            <ScrollView contentContainerClassName="px-3.5 pt-3" refreshControl={refreshControl}>
              <AppCard className="gap-4">
                <AppText variant="subtitle">{t('profile.loadErrorTitle')}</AppText>
                <AppButton label={t('profile.tryAgain')} onPress={() => void query.refetch()} variant="secondary" />
              </AppCard>
            </ScrollView>
          ) : (
            <ProfileSkeleton refreshControl={refreshControl} shouldStackPanels={shouldStackPanels} />
          )}
        </View>
      </>
    );
  }

  const sections = profile.sections ?? {};
  const experienceItems = sections.experience?.items ?? [];
  const educationItems = sections.education?.items ?? [];

  return (
    <>
      <Stack.Screen options={{ headerShown: false, title: '' }} />
      <View className="flex-1" style={{ backgroundColor: '#262626' }}>
        <AppTopBar rightAccessory={backButton} />
        <ScrollView
          className="flex-1"
          contentContainerClassName="gap-5 px-3.5 pt-3 pb-20"
          contentInsetAdjustmentBehavior="automatic"
          refreshControl={refreshControl}>
          <ProfileHero profile={{ ...profile, badges: profile.badges ?? [], sections }} />

          {profile.startup?.name ? <UserStartupCard startup={profile.startup} /> : null}

          {sections.about?.value ? (
            <SectionCard>
              <SectionHeader
                eyebrow={t('profile.about')}
                icon="bulb-outline"
                title={sections.about.title}
              />
              <AppText className="text-[15px] leading-7" selectable tone="muted">
                {sections.about.value}
              </AppText>
            </SectionCard>
          ) : null}

          {sections.skills?.items?.length ? (
            <SectionCard>
              <SectionHeader eyebrow={t('profile.expertise')} icon="construct-outline" title={sections.skills.title} />
              <NamedItemList items={sections.skills.items} tone="warning" />
            </SectionCard>
          ) : null}

          {sections.interests?.items?.length ? (
            <SectionCard>
              <SectionHeader eyebrow={t('profile.focus')} icon="compass-outline" title={sections.interests.title} />
              <NamedItemList items={sections.interests.items} />
            </SectionCard>
          ) : null}

          {sections.personalityAndHobbies?.items?.length ? (
            <SectionCard>
              <SectionHeader
                eyebrow={t('profile.personality')}
                icon="flash-outline"
                title={sections.personalityAndHobbies.title}
              />
              <NamedItemList items={sections.personalityAndHobbies.items} />
            </SectionCard>
          ) : null}

          {experienceItems.length || educationItems.length ? (
            <ExperienceEducationTabs education={educationItems} experience={experienceItems} />
          ) : null}
        </ScrollView>
      </View>
    </>
  );
}
