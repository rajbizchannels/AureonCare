import React from 'react';
import { render, screen, fireEvent } from '@testing-library/react';
import FloatingAssistantButton from './FloatingAssistantButton';

// jsdom has no PointerEvent; without one the coordinates are dropped.
beforeAll(() => {
  if (!window.PointerEvent) {
    window.PointerEvent = class extends MouseEvent { constructor(type, init = {}) { super(type, init); this.pointerId = init.pointerId || 1; } };
  }
});
beforeEach(() => localStorage.clear());

test('a click opens the assistant; a drag moves it to the nearest side instead', () => {
  const onOpen = jest.fn();
  render(<FloatingAssistantButton onOpen={onOpen} />);
  const btn = screen.getByLabelText('AI assistant');
  fireEvent.pointerDown(btn, { clientX: 1000, clientY: 700, button: 0 });
  fireEvent.pointerUp(btn, { clientX: 1000, clientY: 700 });
  expect(onOpen).toHaveBeenCalledTimes(1);

  fireEvent.pointerDown(btn, { clientX: 1000, clientY: 700, button: 0 });
  fireEvent.pointerMove(btn, { clientX: 300, clientY: 300 });
  fireEvent.pointerMove(btn, { clientX: 50, clientY: 200 });
  fireEvent.pointerUp(btn, { clientX: 50, clientY: 200 });
  expect(onOpen).toHaveBeenCalledTimes(1);
  expect(JSON.parse(localStorage.getItem('ac.assistantButton')).side).toBe('left');
});

test('it can be tucked away and brought back', () => {
  const onOpen = jest.fn();
  render(<FloatingAssistantButton onOpen={onOpen} />);
  fireEvent.click(screen.getByLabelText('Tuck AI assistant away'));
  const btn = screen.getByLabelText('Show AI assistant');
  fireEvent.pointerDown(btn, { clientX: 5, clientY: 5, button: 0 });
  fireEvent.pointerUp(btn, { clientX: 5, clientY: 5 });
  expect(onOpen).not.toHaveBeenCalled();
  expect(screen.getByLabelText('AI assistant')).toBeInTheDocument();
});
