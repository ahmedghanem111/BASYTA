import { getDirection, translate } from '@basyta/localization';
import { NavigationContainer } from '@react-navigation/native';
import { createNativeStackNavigator } from '@react-navigation/native-stack';
import React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { LoadingView } from '../components/LoadingView';
import { useCustomerStore } from '../store/useAppStore';
import { customerTheme } from '../theme/theme';

export type CustomerRootStackParamList = {
  FoundationHome: undefined;
};

const Stack = createNativeStackNavigator<CustomerRootStackParamList>();

const FoundationHomeScreen: React.FC = () => {
  const { locale, toggleLocale, isBootstrapping } = useCustomerStore();

  if (isBootstrapping) {
    return <LoadingView />;
  }

  return (
    <View style={[styles.container, { direction: getDirection(locale) }]}>
      <View style={styles.card}>
        <Text style={styles.title}>{translate(locale, 'brand.name')}</Text>
        <Text style={styles.subtitle}>{translate(locale, 'customerApp.title')}</Text>
        <Text style={styles.body}>{translate(locale, 'customerApp.foundationReady')}</Text>

        <Pressable onPress={toggleLocale} style={styles.button}>
          <Text style={styles.buttonText}>{translate(locale, 'common.switchLanguage')}</Text>
        </Pressable>
      </View>
    </View>
  );
};

export const RootNavigator: React.FC = () => {
  return (
    <NavigationContainer>
      <Stack.Navigator screenOptions={{ headerShown: false }}>
        <Stack.Screen name="FoundationHome" component={FoundationHomeScreen} />
      </Stack.Navigator>
    </NavigationContainer>
  );
};

const styles = StyleSheet.create({
  container: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: customerTheme.colors.background,
    padding: customerTheme.spacing.lg,
  },
  card: {
    width: '100%',
    backgroundColor: customerTheme.colors.surface,
    borderRadius: customerTheme.radii.lg,
    padding: customerTheme.spacing.xl,
  },
  title: {
    fontSize: customerTheme.typography.sizes.heading,
    fontWeight: '700',
    color: customerTheme.colors.navy,
    marginBottom: customerTheme.spacing.xs,
  },
  subtitle: {
    fontSize: customerTheme.typography.sizes.subtitle,
    fontWeight: '600',
    color: customerTheme.colors.turquoise,
    marginBottom: customerTheme.spacing.sm,
  },
  body: {
    fontSize: customerTheme.typography.sizes.body,
    color: customerTheme.colors.textPrimary,
    marginBottom: customerTheme.spacing.lg,
  },
  button: {
    minHeight: customerTheme.spacing.minTouchTarget,
    backgroundColor: customerTheme.colors.turquoise,
    borderRadius: customerTheme.radii.md,
    alignItems: 'center',
    justifyContent: 'center',
  },
  buttonText: {
    color: customerTheme.colors.navy,
    fontWeight: '700',
  },
});
