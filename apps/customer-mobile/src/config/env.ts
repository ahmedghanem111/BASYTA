export const customerEnv = {
  apiBaseUrl: process.env.EXPO_PUBLIC_API_URL ?? 'http://10.0.2.2:4100/api/v1',
  appRole: 'CUSTOMER' as const,
};
