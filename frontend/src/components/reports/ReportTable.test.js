import React from 'react';
import { render, screen, fireEvent, within } from '@testing-library/react';
import ReportTable, { isIdColumn, availableColumns, resolveLayout, sortRows, moveColumn } from './ReportTable';

const rows = [
  { id: 'a1', patient_id: 'p-1', patient_name: 'Zoe', amount: 20, service_date: '2026-12-01' },
  { id: 'a2', patient_id: 'p-2', patient_name: 'Adam', amount: 150, service_date: '2026-11-15' },
  { id: 'a3', patient_id: 'p-3', patient_name: 'Mia', amount: 3, service_date: null },
];
const headers = () => screen.getAllByRole('columnheader').map((h) => h.textContent.trim()).filter((x) => x && x !== 'Record details');
const firstColumn = () => screen.getAllByRole('row').slice(1).map((r) => within(r).getAllByRole('cell')[0].textContent);

beforeEach(() => { try { window.localStorage.clear(); } catch { /* none */ } });

test('helpers: ID columns, saved layouts, sorting and moving', () => {
  expect(['id', 'patient_id', 'uuid', 'provider_uuid'].every(isIdColumn)).toBe(true);
  expect(['paid', 'idle_minutes', 'valid'].some(isIdColumn)).toBe(false);
  expect(availableColumns(rows)).toEqual(['patient_name', 'amount', 'service_date']);
  expect(resolveLayout(['a', 'b', 'c'], { order: ['c', 'gone', 'a'], hidden: ['a', 'gone'] })).toEqual({ order: ['c', 'a', 'b'], hidden: ['a'] });
  expect(sortRows(rows, 'amount', 'asc').map((r) => r.amount)).toEqual([3, 20, 150]);
  expect(sortRows(rows, 'service_date', 'desc').map((r) => r.id)).toEqual(['a1', 'a2', 'a3']); // empty last either way
  expect(sortRows(rows, 'service_date', 'asc').map((r) => r.id)).toEqual(['a2', 'a1', 'a3']);
  expect(moveColumn(['a', 'b', 'c'], 2, 0)).toEqual(['c', 'a', 'b']);
});

test('IDs are not shown in the table; clicking a row hands the full record (with IDs) to the popup', () => {
  const onRowClick = jest.fn();
  render(<ReportTable data={rows} onRowClick={onRowClick} />);
  expect(headers()).toEqual(['Patient Name', 'Amount', 'Service Date']);
  expect(screen.queryByText('p-1')).toBeNull();
  fireEvent.click(screen.getByText('Adam'));
  expect(onRowClick).toHaveBeenCalledWith(rows[1]);
});

test('click a header to sort ascending, descending, then back to the original order', () => {
  render(<ReportTable data={rows} />);
  const sortBtn = () => screen.getByRole('button', { name: /^Amount/ });
  fireEvent.click(sortBtn());
  expect(firstColumn()).toEqual(['Mia', 'Zoe', 'Adam']);
  expect(screen.getByRole('columnheader', { name: /Amount/ }).getAttribute('aria-sort')).toBe('ascending');
  fireEvent.click(sortBtn());
  expect(firstColumn()).toEqual(['Adam', 'Zoe', 'Mia']);
  fireEvent.click(sortBtn());
  expect(firstColumn()).toEqual(['Zoe', 'Adam', 'Mia']);
});

test('Columns menu hides, shows and reorders columns, and the layout is remembered', () => {
  const { unmount } = render(<ReportTable data={rows} storageKey="report:test" />);
  fireEvent.click(screen.getByRole('button', { name: /Columns/ }));
  fireEvent.click(screen.getByLabelText('Amount'));
  expect(headers()).toEqual(['Patient Name', 'Service Date']);
  fireEvent.click(screen.getByRole('button', { name: 'Move Service Date up' }));
  fireEvent.click(screen.getByRole('button', { name: 'Move Service Date up' }));
  expect(headers()).toEqual(['Service Date', 'Patient Name']);
  // The last visible column cannot be hidden.
  fireEvent.click(screen.getByLabelText('Patient Name'));
  fireEvent.click(screen.getByLabelText('Service Date'));
  expect(headers()).toEqual(['Service Date']);
  fireEvent.click(screen.getByLabelText('Patient Name'));
  unmount();
  render(<ReportTable data={rows} storageKey="report:test" />);
  expect(headers()).toEqual(['Service Date', 'Patient Name']);
  fireEvent.click(screen.getByRole('button', { name: /Columns/ }));
  fireEvent.click(screen.getByRole('button', { name: /Reset columns/ }));
  expect(headers()).toEqual(['Patient Name', 'Amount', 'Service Date']);
});

test('dragging a header onto another moves the column', () => {
  render(<ReportTable data={rows} />);
  const th = (name) => screen.getByRole('columnheader', { name: new RegExp(name) });
  fireEvent.dragStart(th('Service Date'));
  fireEvent.dragOver(th('Patient Name'));
  fireEvent.drop(th('Patient Name'));
  expect(headers()).toEqual(['Service Date', 'Patient Name', 'Amount']);
});

test('search looks in the visible columns only', () => {
  render(<ReportTable data={rows} />);
  fireEvent.change(screen.getByLabelText(/Search records/), { target: { value: 'p-2' } });
  expect(screen.getByText('No data')).toBeTruthy();
  fireEvent.change(screen.getByLabelText(/Search records/), { target: { value: 'mia' } });
  expect(firstColumn()).toEqual(['Mia']);
});

test('exports follow the table: visible columns in order, searched and sorted rows, all pages', () => {
  const { exportView } = require('./ReportTable');
  const many = Array.from({ length: 40 }, (_, i) => ({ id: `r${i}`, name: `N${String(i).padStart(2, '0')}`, amount: i, note: 'x' }));
  const viewRef = { current: null };
  render(<ReportTable data={many} viewRef={viewRef} storageKey="report:exp" />);
  fireEvent.click(screen.getByRole('button', { name: /Columns/ }));
  fireEvent.click(screen.getByLabelText('Note'));
  fireEvent.click(screen.getByRole('button', { name: 'Move Amount up' }));
  fireEvent.click(screen.getByRole('button', { name: /^Amount/ }));
  fireEvent.click(screen.getByRole('button', { name: /^Amount/ })); // descending
  const out = exportView(viewRef.current, many);
  expect(out.columns).toEqual(['amount', 'name']);
  expect(out.headers).toEqual(['Amount', 'Name']);
  expect(out.rows).toHaveLength(40);
  expect(out.rows[0].amount).toBe(39);
  fireEvent.change(screen.getByLabelText(/Search records/), { target: { value: 'N0' } });
  expect(exportView(viewRef.current, many).rows.map((r) => r.name)).toEqual(['N09', 'N08', 'N07', 'N06', 'N05', 'N04', 'N03', 'N02', 'N01', 'N00']);
  // A view of other data is not used: every non-ID column instead.
  expect(exportView(viewRef.current, rows).columns).toEqual(['patient_name', 'amount', 'service_date']);
});
