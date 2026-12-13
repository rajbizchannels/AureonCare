import React from 'react';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import Repertoriser from './Repertoriser';
import { cj } from './clinicalApi';

jest.mock('./clinicalApi', () => ({ cj: jest.fn() }));

const rubric = { id: 'r001', chapter: 'Mind', rubric: 'Consolation, ameliorates', source: 'library', remedies: [{ abbr: 'Puls.', grade: 3 }, { abbr: 'Phos.', grade: 2 }] };

test('search, add a rubric, see ranked remedies, save to chart', async () => {
  cj.mockImplementation((path, opts) => {
    if (path === '/homeopathy/repertory') return Promise.resolve({ chapters: ['Mind'], note: 'Starter repertory.' });
    if (path.startsWith('/homeopathy/repertory/rubrics')) return Promise.resolve({ total: 1, rubrics: [rubric] });
    if (path === '/homeopathy/repertory/analyse') return Promise.resolve({ method: 'totality', rubrics: [{ ...rubric, weight: opts.body.rubrics[0].weight, eliminate: false }], results: [{ abbr: 'Puls.', name: 'Pulsatilla nigricans', score: 3 * opts.body.rubrics[0].weight, covered: 1, grades: { r001: 3 } }] });
    if (path.endsWith('/repertorisations') && opts) return Promise.resolve({ id: 'x' });
    if (path.endsWith('/repertorisations')) return Promise.resolve([]);
    return Promise.resolve({});
  });
  const give = jest.fn();
  render(<Repertoriser theme="light" patientId="p1" addNotification={jest.fn()} onUseRemedy={give} />);
  fireEvent.change(screen.getByLabelText('Search rubrics'), { target: { value: 'consolation' } });
  fireEvent.click(await screen.findByLabelText('Add rubric Consolation, ameliorates'));
  expect(await screen.findByText('Pulsatilla nigricans')).toBeInTheDocument();
  fireEvent.change(screen.getByLabelText('Weight for Consolation, ameliorates'), { target: { value: '3' } });
  await waitFor(() => expect(screen.getByText('9')).toBeInTheDocument());
  fireEvent.click(screen.getByText('Give'));
  expect(give).toHaveBeenCalledWith(expect.objectContaining({ abbr: 'Puls.' }));
  fireEvent.click(screen.getByText('Save to chart'));
  await waitFor(() => expect(cj).toHaveBeenCalledWith('/homeopathy/patients/p1/repertorisations', expect.objectContaining({ method: 'POST' })));
});
