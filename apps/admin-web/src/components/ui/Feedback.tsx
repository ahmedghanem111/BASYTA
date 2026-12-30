import { adminColors as basytaColors } from '../../theme/colors';
import React from 'react';
import { Button } from './Button';

export const LoadingSkeleton: React.FC<{ rows?: number }> = ({ rows = 3 }) => (
  <div
    className="space-y-3 rounded-2xl border p-5"
    style={{ backgroundColor: basytaColors.surface, borderColor: basytaColors.border }}
    aria-busy="true"
  >
    {Array.from({ length: rows }).map((_, i) => (
      <div key={i} className="h-4 animate-pulse rounded-lg bg-slate-200/80" />
    ))}
  </div>
);

interface EmptyStateProps {
  title: string;
  description?: string;
  action?: React.ReactNode;
}

export const EmptyState: React.FC<EmptyStateProps> = ({ title, description, action }) => (
  <div
    className="flex flex-col items-center justify-center rounded-2xl border px-6 py-10 text-center"
    style={{ backgroundColor: basytaColors.surface, borderColor: basytaColors.border }}
  >
    <h3 className="text-[17px] font-bold" style={{ color: basytaColors.navy }}>
      {title}
    </h3>
    {description && (
      <p className="mt-1.5 max-w-md text-sm" style={{ color: basytaColors.textSecondary }}>
        {description}
      </p>
    )}
    {action && <div className="mt-4">{action}</div>}
  </div>
);

interface ErrorStateProps {
  title: string;
  description?: string;
  retryLabel?: string;
  onRetry?: () => void;
}

export const ErrorState: React.FC<ErrorStateProps> = ({
  title,
  description,
  retryLabel,
  onRetry,
}) => (
  <div
    className="flex flex-col items-center justify-center rounded-2xl border px-6 py-8 text-center"
    style={{ backgroundColor: 'var(--basyta-error-soft)', borderColor: basytaColors.coral }}
    role="alert"
  >
    <h3 className="text-[17px] font-bold" style={{ color: basytaColors.coralDark }}>
      {title}
    </h3>
    {description && (
      <p className="mt-1 max-w-md text-sm" style={{ color: basytaColors.textMuted }}>
        {description}
      </p>
    )}
    {onRetry && retryLabel && (
      <Button variant="danger" size="sm" className="mt-4" onClick={onRetry}>
        {retryLabel}
      </Button>
    )}
  </div>
);
