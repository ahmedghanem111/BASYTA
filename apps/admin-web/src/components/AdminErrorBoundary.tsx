import { adminColors as basytaColors } from '../theme/colors';
import { translate } from '@basyta/localization';
import React from 'react';
import { useAdminStore } from '../store/useAdminStore';

interface ErrorBoundaryState {
  hasError: boolean;
}

export class AdminErrorBoundary extends React.Component<
  { children: React.ReactNode },
  ErrorBoundaryState
> {
  state: ErrorBoundaryState = { hasError: false };

  static getDerivedStateFromError(): ErrorBoundaryState {
    return { hasError: true };
  }

  render() {
    if (this.state.hasError) {
      return <ErrorFallback />;
    }
    return this.props.children;
  }
}

function ErrorFallback() {
  const locale = useAdminStore((s) => s.locale);
  return (
    <div
      className="flex min-h-screen items-center justify-center p-6"
      style={{ backgroundColor: basytaColors.background }}
    >
      <div
        className="max-w-md rounded-xl p-6 text-center shadow-sm"
        style={{ backgroundColor: basytaColors.surface }}
      >
        <p className="mb-4 text-base font-semibold" style={{ color: basytaColors.coral }}>
          {translate(locale, 'common.errorGeneric')}
        </p>
        <button
          type="button"
          onClick={() => window.location.reload()}
          className="rounded-lg px-4 py-2 font-semibold"
          style={{
            backgroundColor: basytaColors.turquoise,
            color: basytaColors.navy,
          }}
        >
          {translate(locale, 'common.retry')}
        </button>
      </div>
    </div>
  );
}
