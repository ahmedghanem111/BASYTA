import { adminColors as basytaColors } from '../../theme/colors';
import React from 'react';

export type StatTone = 'navy' | 'turquoise' | 'orange' | 'green' | 'coral' | 'purple' | 'golden';

interface StatCardProps {
  label: string;
  value: string | number;
  icon?: React.ReactNode;
  tone?: StatTone;
  hint?: string;
}

const ICON_BG_MAP: Record<StatTone, { bg: string; fg: string }> = {
  navy: { bg: 'var(--basyta-stat-navy-soft)', fg: basytaColors.navy },
  turquoise: { bg: 'var(--basyta-stat-turquoise-soft)', fg: basytaColors.turquoise },
  orange: { bg: 'var(--basyta-stat-orange-soft)', fg: basytaColors.orange },
  green: { bg: 'var(--basyta-success-soft)', fg: basytaColors.green },
  coral: { bg: 'var(--basyta-stat-coral-soft)', fg: basytaColors.coral },
  purple: { bg: 'var(--basyta-purple-soft)', fg: basytaColors.purple },
  golden: { bg: 'var(--basyta-stat-golden-soft)', fg: basytaColors.golden },
};

export const StatCard: React.FC<StatCardProps> = ({
  label,
  value,
  icon,
  tone = 'navy',
  hint,
}) => {
  const iconPalette = ICON_BG_MAP[tone];
  return (
    <div
      className="flex items-center justify-between gap-4 rounded-2xl border p-5 shadow-xs"
      style={{
        backgroundColor: basytaColors.surface,
        borderColor: basytaColors.border,
      }}
    >
      <div className="min-w-0">
        <p className="truncate text-xs font-semibold" style={{ color: basytaColors.textMuted }}>
          {label}
        </p>
        <p
          className="mt-1.5 text-[26px] font-extrabold leading-tight"
          style={{ color: basytaColors.navy }}
        >
          {value}
        </p>
        {hint && (
          <p className="mt-1 text-xs" style={{ color: basytaColors.textSecondary }}>
            {hint}
          </p>
        )}
      </div>
      {icon && (
        <div
          className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl"
          style={{ backgroundColor: iconPalette.bg, color: iconPalette.fg }}
        >
          {icon}
        </div>
      )}
    </div>
  );
};
