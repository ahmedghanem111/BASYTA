import { adminColors as basytaColors } from '../../theme/colors';
import React, { useEffect } from 'react';
import { IconButton } from './Button';

interface OverlayProps {
  open: boolean;
  onClose: () => void;
  title: string;
  closeLabel?: string;
  children: React.ReactNode;
}

export const Modal: React.FC<OverlayProps> = ({
  open,
  onClose,
  title,
  closeLabel = 'Close',
  children,
}) => {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/45 p-4"
      role="dialog"
      aria-modal="true"
      aria-label={title}
      onClick={onClose}
    >
      <div
        className="w-full max-w-lg rounded-2xl border p-6 shadow-xl"
        style={{
          backgroundColor: basytaColors.surface,
          borderColor: basytaColors.border,
        }}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="mb-4 flex items-center justify-between gap-3">
          <h3 className="text-[17px] font-bold" style={{ color: basytaColors.navy }}>
            {title}
          </h3>
          <IconButton label={closeLabel} onClick={onClose}>
            ✕
          </IconButton>
        </div>
        {children}
      </div>
    </div>
  );
};

export const Drawer: React.FC<OverlayProps> = ({
  open,
  onClose,
  title,
  closeLabel = 'Close',
  children,
}) => {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end bg-slate-900/45"
      role="dialog"
      aria-modal="true"
      aria-label={title}
      onClick={onClose}
    >
      <div
        className="h-full w-full max-w-md overflow-y-auto border-s p-6 shadow-2xl"
        style={{
          backgroundColor: basytaColors.surface,
          borderColor: basytaColors.border,
        }}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="mb-5 flex items-center justify-between gap-3 border-b pb-3" style={{ borderColor: basytaColors.border }}>
          <h3 className="text-[17px] font-bold" style={{ color: basytaColors.navy }}>
            {title}
          </h3>
          <IconButton label={closeLabel} onClick={onClose}>
            ✕
          </IconButton>
        </div>
        {children}
      </div>
    </div>
  );
};
