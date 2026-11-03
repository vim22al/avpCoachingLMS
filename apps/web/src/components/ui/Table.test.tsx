import { render, screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { Table, type TableColumn } from './Table';

interface Student {
  id: number;
  name: string;
  email: string;
  progress: number;
}

const COLUMNS: TableColumn<Student>[] = [
  { key: 'name', header: 'Name' },
  { key: 'email', header: 'Email', hideOnMobile: true },
  { key: 'progress', header: 'Progress', render: (row) => `${row.progress}%` },
];

const ROWS: Student[] = [
  { id: 1, name: 'Asha', email: 'asha@example.com', progress: 40 },
  { id: 2, name: 'Ravi', email: 'ravi@example.com', progress: 100 },
];

describe('Table', () => {
  it('renders a captioned table with a row per item', () => {
    render(<Table caption="Students" columns={COLUMNS} rows={ROWS} getRowKey={(row) => row.id} />);
    const table = screen.getByRole('table', { name: 'Students' });

    expect(within(table).getAllByRole('columnheader')).toHaveLength(3);
    const rows = within(table).getAllByRole('row');
    expect(rows).toHaveLength(3);
    expect(within(rows[1]!).getByText('asha@example.com')).toBeInTheDocument();
    expect(within(rows[2]!).getByText('100%')).toBeInTheDocument();
  });

  it('renders each row as a label/value card for mobile, skipping hidden columns', () => {
    render(<Table caption="Students" columns={COLUMNS} rows={ROWS} getRowKey={(row) => row.id} />);
    const cards = within(screen.getByRole('list', { name: 'Students' })).getAllByRole('listitem');

    expect(cards).toHaveLength(2);
    const first = within(cards[0]!);
    expect(first.getByText('Name')).toBeInTheDocument();
    expect(first.getByText('Asha')).toBeInTheDocument();
    expect(first.getByText('40%')).toBeInTheDocument();
    expect(first.queryByText('Email')).not.toBeInTheDocument();
  });

  it('shows the empty state when there are no rows', () => {
    render(
      <Table
        caption="Students"
        columns={COLUMNS}
        rows={[]}
        getRowKey={(row) => row.id}
        emptyTitle="No students yet"
      />,
    );

    expect(screen.getByRole('heading', { name: 'No students yet' })).toBeInTheDocument();
    expect(screen.queryByRole('table')).not.toBeInTheDocument();
  });

  it('announces loading instead of rendering rows', () => {
    render(
      <Table
        caption="Students"
        columns={COLUMNS}
        rows={ROWS}
        getRowKey={(row) => row.id}
        loading
      />,
    );

    expect(screen.getByRole('status')).toHaveTextContent('Loading Students');
    expect(screen.queryByRole('table')).not.toBeInTheDocument();
  });
});
