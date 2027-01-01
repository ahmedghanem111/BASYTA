import { getDirection, translate } from '@basyta/localization';
import { NavigationContainer } from '@react-navigation/native';
import { createNativeStackNavigator } from '@react-navigation/native-stack';
import React, { useEffect, useState } from 'react';
import { BackHandler, I18nManager, Pressable, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { LoadingView } from '../components/LoadingView';
import { resolveHeaderFlexDirection } from '../components/ui/BasytaHeader';
import { CaptainFinanceScreen } from '../screens/CaptainFinanceScreen';
import { CaptainOrdersScreen } from '../screens/CaptainOrdersScreen';
import { OtpLoginScreen } from '../screens/auth/OtpLoginScreen';
import { OtpVerificationScreen } from '../screens/auth/OtpVerificationScreen';
import { CaptainHomeScreen } from '../screens/home/CaptainHomeScreen';
import { CaptainProfileScreen } from '../screens/profile/CaptainProfileScreen';
import { useCaptainStore } from '../store/useAppStore';
import { captainFont, captainTheme } from '../theme/theme';

export type CaptainAuthStackParamList = {
  OtpLogin: undefined;
  OtpVerification: { phone: string; cooldownSeconds: number };
};

export type CaptainRootStackParamList = {
  FoundationHome: undefined;
  CaptainOrders: undefined;
  CaptainFinance: undefined;
  CaptainProfile: undefined;
};

type MainTabId = 'home' | 'finance' | 'profile';

export const MAIN_TAB_ITEMS: ReadonlyArray<{ id: MainTabId; labelKey: string }> = [
  { id: 'home', labelKey: 'captainApp.nav.home' },
  { id: 'finance', labelKey: 'captainApp.nav.finance' },
  { id: 'profile', labelKey: 'captainApp.nav.profile' },
];

/**
 * Resolves explicit row flexDirection and verifies resulting visual left-to-right order
 * for horizontal rows (tab bar and Home tracking status row) across all 4 (locale, nativeIsRtl) pairs.
 */
export function resolveDirectionalRowLayout(
  locale: 'ar' | 'en',
  nativeIsRtl: boolean = I18nManager.isRTL,
): {
  flexDirection: 'row' | 'row-reverse';
  visualLeftToRightTabIds: MainTabId[];
  visualLeftToRightStatusSlots: Array<'label' | 'badge'>;
} {
  const flexDirection = resolveHeaderFlexDirection(locale, nativeIsRtl);
  const rendersRightToLeft =
    (nativeIsRtl && flexDirection === 'row') || (!nativeIsRtl && flexDirection === 'row-reverse');
  const baseTabs = MAIN_TAB_ITEMS.map((t) => t.id);
  const baseStatus: Array<'label' | 'badge'> = ['label', 'badge'];
  return {
    flexDirection,
    visualLeftToRightTabIds: rendersRightToLeft ? [...baseTabs].reverse() : baseTabs,
    visualLeftToRightStatusSlots: rendersRightToLeft ? [...baseStatus].reverse() : baseStatus,
  };
}

const AuthStack = createNativeStackNavigator<CaptainAuthStackParamList>();
const AppStack = createNativeStackNavigator<CaptainRootStackParamList>();

const MainTabsShell: React.FC = () => {
  const { locale } = useCaptainStore();
  const [activeTab, setActiveTab] = useState<MainTabId>('home');
  const insets = useSafeAreaInsets();
  const direction = getDirection(locale);
  const tabRowLayout = resolveDirectionalRowLayout(locale);

  useEffect(() => {
    if (typeof BackHandler?.addEventListener !== 'function') return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      if (activeTab !== 'home') {
        setActiveTab('home');
        return true;
      }
      return false;
    });
    return () => sub.remove();
  }, [activeTab]);

  return (
    <View style={[styles.shell, { direction }]}>
      <View style={styles.tabContent}>
        {activeTab === 'home' ? (
          <CaptainHomeScreen
            onOpenFinanceTab={() => setActiveTab('finance')}
            onOpenProfileTab={() => setActiveTab('profile')}
          />
        ) : activeTab === 'finance' ? (
          <CaptainFinanceScreen />
        ) : (
          <CaptainProfileScreen />
        )}
      </View>

      <View
        style={[
          styles.tabBar,
          {
            flexDirection: tabRowLayout.flexDirection,
            paddingBottom: Math.max(insets.bottom, captainTheme.spacing.xs),
          },
        ]}
        accessibilityRole="tablist"
      >
        {MAIN_TAB_ITEMS.map((tab) => {
          const isSelected = activeTab === tab.id;
          return (
            <Pressable
              key={tab.id}
              testID={`captain-tab-${tab.id}`}
              accessibilityRole="tab"
              accessibilityState={{ selected: isSelected }}
              onPress={() => setActiveTab(tab.id)}
              style={[styles.tabItem, isSelected ? styles.tabItemActive : null]}
            >
              <Text style={[styles.tabLabel, isSelected ? styles.tabLabelActive : null]}>
                {translate(locale, tab.labelKey)}
              </Text>
            </Pressable>
          );
        })}
      </View>
    </View>
  );
};

export const RootNavigator: React.FC = () => {
  const { isBootstrapping, accessToken, captainId } = useCaptainStore();

  if (isBootstrapping) {
    return <LoadingView />;
  }

  const isAuthenticated = Boolean(accessToken && captainId);

  return (
    <NavigationContainer>
      {isAuthenticated ? (
        <AppStack.Navigator screenOptions={{ headerShown: false }}>
          <AppStack.Screen name="FoundationHome" component={MainTabsShell} />
          <AppStack.Screen name="CaptainOrders" component={CaptainOrdersScreen} />
          <AppStack.Screen name="CaptainFinance" component={CaptainFinanceScreen} />
          <AppStack.Screen name="CaptainProfile" component={CaptainProfileScreen} />
        </AppStack.Navigator>
      ) : (
        <AuthStack.Navigator screenOptions={{ headerShown: false }}>
          <AuthStack.Screen name="OtpLogin" component={OtpLoginScreen} />
          <AuthStack.Screen name="OtpVerification" component={OtpVerificationScreen} />
        </AuthStack.Navigator>
      )}
    </NavigationContainer>
  );
};

const styles = StyleSheet.create({
  shell: {
    flex: 1,
    backgroundColor: captainTheme.colors.background,
  },
  tabContent: {
    flex: 1,
  },
  tabBar: {
    flexDirection: 'row',
    backgroundColor: captainTheme.colors.surface,
    borderTopWidth: 1,
    borderTopColor: captainTheme.colors.border,
    paddingTop: captainTheme.spacing.xs,
    paddingHorizontal: captainTheme.spacing.sm,
    gap: captainTheme.spacing.xs,
  },
  tabItem: {
    flex: 1,
    minHeight: 48,
    borderRadius: captainTheme.radius.md,
    alignItems: 'center',
    justifyContent: 'center',
  },
  tabItemActive: {
    backgroundColor: '#E3F7F6',
  },
  tabLabel: {
    color: captainTheme.colors.textMuted,
    fontSize: 13,
    ...captainFont('bold'),
  },
  tabLabelActive: {
    color: captainTheme.colors.navy,
    ...captainFont('extraBold'),
  },
});
