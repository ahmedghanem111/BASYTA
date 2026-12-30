import { adminColors as basytaColors } from '../../theme/colors';
import { translate } from '@basyta/localization';
import React from 'react';
import { Link } from 'react-router-dom';
import { useAdminStore } from '../../store/useAdminStore';

interface PermissionGateNoticeProps {
  requiredPermission?: string;
  compact?: boolean;
}

export const PermissionGateNotice: React.FC<PermissionGateNoticeProps> = ({
  requiredPermission,
  compact = false,
}) => {
  const locale = useAdminStore((s) => s.locale);
  const accessToken = useAdminStore((s) => s.accessToken);

  return (
    <div
      className={`rounded-2xl border ${compact ? 'p-4' : 'p-6'} text-sm`}
      style={{
        backgroundColor: basytaColors.surface,
        borderColor: basytaColors.border,
        color: basytaColors.textMuted,
      }}
      role="status"
    >
      <p className="font-bold" style={{ color: basytaColors.navy }}>
        {accessToken
          ? translate(locale, 'adminWeb.ui.permissionRequired')
          : translate(locale, 'adminWeb.ui.signInRequired')}
      </p>
      {requiredPermission && (
        <p className="mt-1 text-xs" style={{ color: basytaColors.textSecondary }}>
          {requiredPermission}
        </p>
      )}
      {!accessToken && (
        <div className="mt-3">
          <Link
            to="/finance"
            className="inline-flex min-h-[36px] items-center rounded-xl px-3.5 py-1.5 text-xs font-bold transition"
            style={{
              backgroundColor: basytaColors.turquoise,
              color: basytaColors.navy,
            }}
          >
            {translate(locale, 'adminWeb.ui.goToSignIn')}
          </Link>
        </div>
      )}
    </div>
  );
};
