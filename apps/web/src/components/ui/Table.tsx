import type { Key, ReactNode } from 'react';
import { cn } from '../../lib/cn';
import { EmptyState } from './EmptyState';
import { Skeleton } from './Skeleton';

export interface TableColumn<Row> {
  key: string;
  header: string;
  /** Cell content. Defaults to `row[key]` when that is a string or number. */
  render?: (row: Row) => ReactNode;
  /** Leaves the column out of the stacked mobile cards (e.g. secondary metadata). */
  hideOnMobile?: boolean;
  className?: string;
}

interface TableProps<Row> {
  columns: TableColumn<Row>[];
  rows: Row[];
  getRowKey: (row: Row) => Key;
  /** Describes the table for screen readers; visually hidden unless `showCaption` is set. */
  caption: string;
  showCaption?: boolean;
  loading?: boolean;
  /** Number of placeholder rows shown while loading. */
  loadingRows?: number;
  emptyTitle?: string;
  emptyDescription?: string;
  emptyAction?: ReactNode;
  className?: string;
}

function cellContent<Row>(column: TableColumn<Row>, row: Row): ReactNode {
  if (column.render) return column.render(row);
  const value = (row as Record<string, unknown>)[column.key];
  return typeof value === 'string' || typeof value === 'number' ? value : null;
}

/**
 * A real <table> from md up; below that each row becomes a card of label/value pairs, so wide
 * data never forces horizontal scrolling on a phone.
 */
export function Table<Row>({
  columns,
  rows,
  getRowKey,
  caption,
  showCaption = false,
  loading = false,
  loadingRows = 3,
  emptyTitle = 'Nothing here yet',
  emptyDescription,
  emptyAction,
  className,
}: TableProps<Row>) {
  if (loading) {
    return (
      <div role="status" className={cn('flex flex-col gap-3', className)}>
        <span className="sr-only">Loading {caption}</span>
        {Array.from({ length: loadingRows }, (_, index) => (
          <Skeleton key={index} className="h-12 w-full" />
        ))}
      </div>
    );
  }

  if (rows.length === 0) {
    return (
      <div className={className}>
        <EmptyState title={emptyTitle} description={emptyDescription} action={emptyAction} />
      </div>
    );
  }

  const mobileColumns = columns.filter((column) => !column.hideOnMobile);

  return (
    <div className={className}>
      <div className="hidden overflow-x-auto rounded-xl border border-border bg-surface md:block">
        <table className="w-full text-left text-sm">
          <caption className={showCaption ? 'p-4 text-left font-semibold text-ink' : 'sr-only'}>
            {caption}
          </caption>
          <thead className="border-b border-border bg-background text-muted">
            <tr>
              {columns.map((column) => (
                <th
                  key={column.key}
                  scope="col"
                  className={cn('px-4 py-3 font-semibold', column.className)}
                >
                  {column.header}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            {rows.map((row) => (
              <tr key={getRowKey(row)}>
                {columns.map((column) => (
                  <td key={column.key} className={cn('px-4 py-3 text-ink', column.className)}>
                    {cellContent(column, row)}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <ul aria-label={caption} className="flex flex-col gap-3 md:hidden">
        {rows.map((row) => (
          <li key={getRowKey(row)} className="rounded-xl border border-border bg-surface p-4">
            <dl className="flex flex-col gap-2 text-sm">
              {mobileColumns.map((column) => (
                <div key={column.key} className="flex justify-between gap-4">
                  <dt className="font-medium text-muted">{column.header}</dt>
                  <dd className="min-w-0 text-right break-words text-ink">
                    {cellContent(column, row)}
                  </dd>
                </div>
              ))}
            </dl>
          </li>
        ))}
      </ul>
    </div>
  );
}
