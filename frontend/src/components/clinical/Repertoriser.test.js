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

test('picks a repertory, shows its chapters and licence, and says when results are a page of many', async () => {
  const meta = { default: 'publicum', repertories: [
    { key: 'publicum', name: 'Repertorium Publicum', size: 74481, chapters: ['Mind', 'Stomach'], description: "English repertory built on Kent's Repertory.", licence: 'GPL v3 (OpenRep / OOREP).' },
    { key: 'kent-de', name: 'Kents Repertorium (Deutsch)', size: 68120, chapters: ['Gemüt'], description: 'Kent in German.', licence: 'GPL v3 (OpenRep fork).' },
  ] };
  const many = { total: 370, rubrics: [{ id: 'pu:1', chapter: 'Mind', rubric: 'fear', source: 'publicum', remedies: Array.from({ length: 45 }, (_, i) => ({ abbr: `R${i}.`, grade: 1 })) }] };
  cj.mockImplementation((path) => {
    if (path === '/homeopathy/repertory') return Promise.resolve(meta);
    if (path.startsWith('/homeopathy/repertory/rubrics')) return Promise.resolve(many);
    return Promise.resolve([]);
  });
  render(<Repertoriser theme="light" addNotification={jest.fn()} />);
  expect(await screen.findByText(/built on Kent's Repertory\. Licence: GPL v3/)).toBeInTheDocument();
  fireEvent.change(screen.getByLabelText('Search rubrics'), { target: { value: 'fear' } });
  expect(await screen.findByText(/Showing 1 of 370 matches/)).toBeInTheDocument();
  expect(screen.getByText('+5 more')).toBeInTheDocument();
  await waitFor(() => expect(cj).toHaveBeenCalledWith(expect.stringMatching(/repertory=publicum/)));
  fireEvent.change(screen.getByLabelText('Repertory'), { target: { value: 'kent-de' } });
  expect(screen.getByRole('option', { name: 'Gemüt' })).toBeInTheDocument();
  await waitFor(() => expect(cj).toHaveBeenCalledWith(expect.stringMatching(/repertory=kent-de/)));
});
