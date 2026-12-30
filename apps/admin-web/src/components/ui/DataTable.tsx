import { adminColors as basytaColors } from '../../theme/colors';
import React from 'react';

export interface DataTableColumn<T> {
  key: string;
  header: string;
  render: (row: T) => React.ReactNode;
  className?: string;
}

interface DataTableProps<T> {
  columns: Array<DataTableColumn<T>>;
  rows: T[];
  rowKey: (row: T) => string;
  emptyState?: React.ReactNode;
}

export function DataTable<T>({ columns, rows, rowKey, emptyState }: DataTableProps<T>) {
  if (rows.length === 0 && emptyState) {
    return <>{emptyState}</>;
  }

  return (
    <div
      className="overflow-hidden rounded-2xl border shadow-xs"
      style={{
        backgroundColor: basytaColors.surface,
        borderColor: basytaColors.border,
      }}
    >
      <div className="overflow-x-auto">
        <table className="w-full border-collapse text-start text-[15px]">
          <thead>
            <tr
              className="border-b text-xs font-bold"
              style={{
                borderColor: basytaColors.border,
                color: basytaColors.textMuted,
              }}
            >
              {columns.map((col) => (
                <th key={col.key} className={`whitespace-nowrap px-4 py-3.5 text-start ${col.className ?? ''}`}>
                  {col.header}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr
                key={rowKey(row)}
                className="border-b last:border-b-0 hover:bg-slate-50/60"
                style={{
                  borderColor: basytaColors.border,
                  color: basytaColors.textPrimary,
                }}
              >
                {columns.map((col) => (
                  <td key={col.key} className={`px-4 py-3.5 align-middle ${col.className ?? ''}`}>
                    {col.render(row)}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
