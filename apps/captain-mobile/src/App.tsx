import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import React, { useEffect } from 'react';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { CaptainErrorBoundary } from './components/ErrorBoundary';
import { RootNavigator } from './navigation/RootNavigator';
import { useCaptainStore } from './store/useAppStore';
import {
  initializeTrackingRuntime,
  runStartupRecoveryIfAuthenticated,
  setE2eBatchApiBaseUrlOverride,
  syncActiveAssignmentIfAuthenticated,
  syncRealtimeConnection,
} from './tracking/trackingRuntime';

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      retry: 1,
    },
  },
});

export interface CaptainAppLaunchProps {
  e2eCaptainToken?: string;
  e2eCaptainId?: string;
  e2eApiBaseUrl?: string;
}

export function App(props: CaptainAppLaunchProps = {}): React.JSX.Element {
  const accessToken = useCaptainStore((s) => s.accessToken);
  const captainId = useCaptainStore((s) => s.captainId);

  useEffect(() => {
    setE2eBatchApiBaseUrlOverride(props.e2eApiBaseUrl);
    if (props.e2eCaptainId && props.e2eCaptainToken) {
      useCaptainStore
        .getState()
        .setAuthSession(props.e2eCaptainId, props.e2eCaptainToken);
    }
  }, [props.e2eCaptainId, props.e2eCaptainToken, props.e2eApiBaseUrl]);

  useEffect(() => {
    return initializeTrackingRuntime();
  }, []);

  useEffect(() => {
    syncRealtimeConnection();
    if (accessToken && captainId) {
      void runStartupRecoveryIfAuthenticated().then(() =>
        syncActiveAssignmentIfAuthenticated(),
      );
    }
  }, [accessToken, captainId]);

  return (
    <CaptainErrorBoundary>
      <SafeAreaProvider>
        <QueryClientProvider client={queryClient}>
          <RootNavigator />
        </QueryClientProvider>
      </SafeAreaProvider>
    </CaptainErrorBoundary>
  );
}

export default App;
