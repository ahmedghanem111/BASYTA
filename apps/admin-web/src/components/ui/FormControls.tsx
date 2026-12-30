import { adminColors as basytaColors } from '../../theme/colors';
import React from 'react';

interface SearchInputProps extends React.InputHTMLAttributes<HTMLInputElement> {
  label?: string;
}

export const SearchInput: React.FC<SearchInputProps> = ({
  label,
  className = '',
  ...rest
}) => (
  <label className={`relative block ${className}`}>
    {label && (
      <span className="mb-1 block text-xs font-semibold" style={{ color: basytaColors.textMuted }}>
        {label}
      </span>
    )}
    <div className="relative flex items-center">
      <svg
        aria-hidden="true"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.75"
        className="pointer-events-none absolute start-3 h-4 w-4"
        style={{ color: basytaColors.textSecondary }}
      >
        <circle cx="11" cy="11" r="7" />
        <path d="m20 20-3.5-3.5" strokeLinecap="round" />
      </svg>
      <input
        type="search"
        className="min-h-[42px] w-full rounded-xl border py-2 pe-3 ps-9 text-sm transition"
        style={{
          backgroundColor: basytaColors.surface,
          borderColor: basytaColors.border,
          color: basytaColors.textPrimary,
        }}
        {...rest}
      />
    </div>
  </label>
);

interface SelectOption {
  value: string;
  label: string;
}

interface SelectFieldProps extends React.SelectHTMLAttributes<HTMLSelectElement> {
  label?: string;
  options: SelectOption[];
}

export const SelectField: React.FC<SelectFieldProps> = ({
  label,
  options,
  className = '',
  ...rest
}) => (
  <label className={`block ${className}`}>
    {label && (
      <span className="mb-1 block text-xs font-semibold" style={{ color: basytaColors.textMuted }}>
        {label}
      </span>
    )}
    <select
      className="min-h-[42px] w-full rounded-xl border px-3 py-2 text-sm font-medium transition"
      style={{
        backgroundColor: basytaColors.surface,
        borderColor: basytaColors.border,
        color: basytaColors.textPrimary,
      }}
      {...rest}
    >
      {options.map((opt) => (
        <option key={opt.value} value={opt.value}>
          {opt.label}
        </option>
      ))}
    </select>
  </label>
);

interface FilterPillItem {
  id: string;
  label: string;
}

interface FilterPillsProps {
  items: FilterPillItem[];
  activeId: string;
  onSelect: (id: string) => void;
}

export const FilterPills: React.FC<FilterPillsProps> = ({ items, activeId, onSelect }) => (
  <div className="flex flex-wrap items-center gap-2" role="tablist">
    {items.map((item) => {
      const isActive = item.id === activeId;
      return (
        <button
          key={item.id}
          type="button"
          role="tab"
          aria-selected={isActive}
          onClick={() => onSelect(item.id)}
          className="cursor-pointer rounded-xl border px-4 py-2 text-xs font-bold transition"
          style={
            isActive
              ? {
                  backgroundColor: basytaColors.navy,
                  borderColor: basytaColors.navy,
                  color: basytaColors.surface,
                }
              : {
                  backgroundColor: basytaColors.surface,
                  borderColor: basytaColors.border,
                  color: basytaColors.textPrimary,
                }
          }
        >
          {item.label}
        </button>
      );
    })}
  </div>
);
