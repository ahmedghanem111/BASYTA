import { translate } from '@basyta/localization';
import React from 'react';
import { Button } from './ui/Button';
import { useAdminStore } from '../store/useAdminStore';
import { useAdminTheme } from '../theme/useAdminTheme';

export const AdminThemeToggle: React.FC = () => {
  const locale = useAdminStore((state) => state.locale);
  const { theme, toggleTheme, persistenceError } = useAdminTheme();
  const switchLabel =
    theme === 'dark'
      ? translate(locale, 'adminWeb.theme.switchToLight')
      : translate(locale, 'adminWeb.theme.switchToDark');
  const modeLabel =
    theme === 'dark'
      ? translate(locale, 'adminWeb.theme.lightLabel')
      : translate(locale, 'adminWeb.theme.darkLabel');

  return (
    <div className="flex flex-wrap items-center gap-2">
      <Button
        variant="secondary"
        aria-label={switchLabel}
        aria-pressed={theme === 'dark'}
        onClick={toggleTheme}
      >
        <svg
          aria-hidden="true"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.8"
          className="h-4 w-4"
        >
          {theme === 'dark' ? (
            <path
              d="M20.2 15.1A8.4 8.4 0 0 1 8.9 3.8 8.5 8.5 0 1 0 20.2 15.1Z"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          ) : (
            <>
              <circle cx="12" cy="12" r="4" />
              <path
                d="M12 2v2m0 16v2M4.93 4.93l1.42 1.42m11.3 11.3 1.42 1.42M2 12h2m16 0h2M4.93 19.07l1.42-1.42m11.3-11.3 1.42-1.42"
                strokeLinecap="round"
              />
            </>
          )}
        </svg>
        {modeLabel}
      </Button>
      {persistenceError && (
        <span className="text-xs" role="status">
          {translate(locale, 'adminWeb.theme.persistenceError')}
        </span>
      )}
    </div>
  );
};
