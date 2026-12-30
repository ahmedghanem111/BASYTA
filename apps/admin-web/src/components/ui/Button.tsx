import { adminColors as basytaColors } from '../../theme/colors';
import React from 'react';

export type ButtonVariant = 'primary' | 'secondary' | 'success' | 'danger' | 'ghost';

interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: 'sm' | 'md';
}

const VARIANT_STYLES: Record<ButtonVariant, React.CSSProperties> = {
  primary: {
    backgroundColor: basytaColors.turquoise,
    color: basytaColors.buttonText,
    borderColor: basytaColors.turquoise,
  },
  secondary: {
    backgroundColor: basytaColors.surface,
    color: basytaColors.navy,
    borderColor: basytaColors.border,
  },
  success: {
    backgroundColor: basytaColors.green,
    color: basytaColors.buttonText,
    borderColor: basytaColors.green,
  },
  danger: {
    backgroundColor: basytaColors.surface,
    color: basytaColors.coralDark,
    borderColor: basytaColors.coral,
  },
  ghost: {
    backgroundColor: 'transparent',
    color: basytaColors.navy,
    borderColor: 'transparent',
  },
};

export const Button: React.FC<ButtonProps> = ({
  variant = 'primary',
  size = 'md',
  className = '',
  style,
  type = 'button',
  children,
  ...rest
}) => {
  const paddingClass = size === 'sm' ? 'px-3 py-1.5 text-xs' : 'px-4 py-2 text-sm';
  return (
    <button
      type={type}
      className={`inline-flex min-h-[40px] cursor-pointer items-center justify-center gap-2 rounded-xl border font-bold transition hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-50 ${paddingClass} ${className}`}
      style={{ ...VARIANT_STYLES[variant], ...style }}
      {...rest}
    >
      {children}
    </button>
  );
};

interface IconButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  label: string;
}

export const IconButton: React.FC<IconButtonProps> = ({
  label,
  className = '',
  style,
  type = 'button',
  children,
  ...rest
}) => (
  <button
    type={type}
    aria-label={label}
    title={label}
    className={`inline-flex h-10 w-10 cursor-pointer items-center justify-center rounded-xl border transition hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-50 ${className}`}
    style={{
      backgroundColor: basytaColors.surface,
      borderColor: basytaColors.border,
      color: basytaColors.navy,
      ...style,
    }}
    {...rest}
  >
    {children}
  </button>
);
