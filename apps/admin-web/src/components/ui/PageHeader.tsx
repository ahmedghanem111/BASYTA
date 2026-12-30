import { adminColors as basytaColors } from '../../theme/colors';
import React from 'react';
import { Link } from 'react-router-dom';

export interface BreadcrumbItem {
  label: string;
  to?: string;
}

export const Breadcrumbs: React.FC<{ items: BreadcrumbItem[] }> = ({ items }) => (
  <nav aria-label="Breadcrumb" className="flex flex-wrap items-center gap-1.5 text-xs font-semibold">
    {items.map((item, idx) => (
      <React.Fragment key={`${item.label}-${idx}`}>
        {idx > 0 && <span style={{ color: basytaColors.textSecondary }}>/</span>}
        {item.to ? (
          <Link to={item.to} className="hover:underline" style={{ color: basytaColors.textMuted }}>
            {item.label}
          </Link>
        ) : (
          <span style={{ color: basytaColors.navy }}>{item.label}</span>
        )}
      </React.Fragment>
    ))}
  </nav>
);

interface PageHeaderProps {
  title: string;
  subtitle?: string;
  breadcrumbs?: BreadcrumbItem[];
  actions?: React.ReactNode;
}

export const PageHeader: React.FC<PageHeaderProps> = ({
  title,
  subtitle,
  breadcrumbs,
  actions,
}) => (
  <div className="mb-6 flex flex-wrap items-center justify-between gap-4">
    <div>
      {breadcrumbs && breadcrumbs.length > 0 && (
        <div className="mb-1">
          <Breadcrumbs items={breadcrumbs} />
        </div>
      )}
      <h2 className="text-[22px] font-extrabold leading-snug" style={{ color: basytaColors.navy }}>
        {title}
      </h2>
      {subtitle && (
        <p className="mt-0.5 text-sm" style={{ color: basytaColors.textMuted }}>
          {subtitle}
        </p>
      )}
    </div>
    {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
  </div>
);
