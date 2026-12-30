import { adminColors as basytaColors } from '../../theme/colors';
import React from 'react';

export type BadgeTone = 'turquoise' | 'orange' | 'green' | 'golden' | 'coral' | 'purple' | 'neutral';

interface StatusBadgeProps {
  tone?: BadgeTone;
  children: React.ReactNode;
  className?: string;
}

const TONE_MAP: Record<BadgeTone, { bg: string; text: string }> = {
  turquoise: { bg: basytaColors.turquoise, text: basytaColors.buttonText },
  orange: { bg: basytaColors.orange, text: basytaColors.buttonText },
  green: { bg: basytaColors.green, text: basytaColors.buttonText },
  golden: { bg: basytaColors.golden, text: basytaColors.buttonText },
  coral: { bg: 'var(--basyta-error-soft)', text: basytaColors.coralDark },
  purple: { bg: 'var(--basyta-purple-soft)', text: basytaColors.purple },
  neutral: { bg: 'var(--basyta-neutral-soft)', text: basytaColors.textMuted },
};

export const StatusBadge: React.FC<StatusBadgeProps> = ({
  tone = 'neutral',
  children,
  className = '',
}) => {
  const palette = TONE_MAP[tone];
  return (
    <span
      className={`inline-flex items-center rounded-full px-3 py-1 text-xs font-bold leading-none ${className}`}
      style={{ backgroundColor: palette.bg, color: palette.text }}
    >
      {children}
    </span>
  );
};
