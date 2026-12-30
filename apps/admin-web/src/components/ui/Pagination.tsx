import { adminColors as basytaColors } from '../../theme/colors';
import React from 'react';
import { Button } from './Button';

interface PaginationProps {
  page: number;
  limit: number;
  total: number;
  onPageChange: (nextPage: number) => void;
  previousLabel: string;
  nextLabel: string;
  pageLabel: string;
}

export const Pagination: React.FC<PaginationProps> = ({
  page,
  limit,
  total,
  onPageChange,
  previousLabel,
  nextLabel,
  pageLabel,
}) => {
  const totalPages = Math.max(1, Math.ceil(total / Math.max(1, limit)));
  if (totalPages <= 1 && page === 1) return null;

  return (
    <div
      className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border px-4 py-3 text-sm"
      style={{
        backgroundColor: basytaColors.surface,
        borderColor: basytaColors.border,
        color: basytaColors.textSecondary,
      }}
    >
      <span>
        {pageLabel} {page} / {totalPages} ({total})
      </span>
      <div className="flex items-center gap-2">
        <Button
          variant="secondary"
          size="sm"
          disabled={page <= 1}
          onClick={() => onPageChange(page - 1)}
        >
          {previousLabel}
        </Button>
        <Button
          variant="secondary"
          size="sm"
          disabled={page >= totalPages}
          onClick={() => onPageChange(page + 1)}
        >
          {nextLabel}
        </Button>
      </div>
    </div>
  );
};
