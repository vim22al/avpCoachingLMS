import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useToast } from '../../hooks/useToast';
import type { ToastOptions } from './toast-context';
import { ToastProvider } from './Toast';

function Trigger({ options }: { options: ToastOptions }) {
  const { toast } = useToast();
  return (
    <button type="button" onClick={() => toast(options)}>
      Notify
    </button>
  );
}

function renderToast(options: ToastOptions, maxVisible?: number) {
  render(
    <ToastProvider duration={3000} maxVisible={maxVisible}>
      <Trigger options={options} />
    </ToastProvider>,
  );
  return () => fireEvent.click(screen.getByRole('button', { name: 'Notify' }));
}

describe('Toast', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('shows a toast in the polite live region and auto-dismisses it', () => {
    const notify = renderToast({ title: 'Saved', variant: 'success' });

    notify();
    const toast = screen.getByText('Saved');
    expect(toast.closest('[aria-live]')).toHaveAttribute('aria-live', 'polite');

    act(() => {
      vi.advanceTimersByTime(2999);
    });
    expect(screen.getByText('Saved')).toBeInTheDocument();

    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(screen.queryByText('Saved')).not.toBeInTheDocument();
  });

  it('pauses auto-dismiss while hovered and resumes with the time left', () => {
    const notify = renderToast({ title: 'Saved', variant: 'success' });

    notify();
    const toast = screen.getByText('Saved');
    act(() => {
      vi.advanceTimersByTime(2000);
    });
    fireEvent.mouseEnter(toast);
    act(() => {
      vi.advanceTimersByTime(10000);
    });
    expect(screen.getByText('Saved')).toBeInTheDocument();

    fireEvent.mouseLeave(toast);
    act(() => {
      vi.advanceTimersByTime(999);
    });
    expect(screen.getByText('Saved')).toBeInTheDocument();
    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(screen.queryByText('Saved')).not.toBeInTheDocument();
  });

  it('pauses auto-dismiss while the dismiss button has keyboard focus', () => {
    const notify = renderToast({ title: 'Saved' });

    notify();
    act(() => {
      screen.getByRole('button', { name: 'Dismiss notification: Saved' }).focus();
    });
    act(() => {
      vi.advanceTimersByTime(10000);
    });
    expect(screen.getByText('Saved')).toBeInTheDocument();
  });

  it('announces errors assertively', () => {
    const notify = renderToast({ title: 'Payment failed', variant: 'error' });

    notify();
    expect(screen.getByText('Payment failed').closest('[aria-live]')).toHaveAttribute(
      'aria-live',
      'assertive',
    );
  });

  it('dismisses manually', () => {
    const notify = renderToast({ title: 'Heads up', duration: 0 });

    notify();
    fireEvent.click(screen.getByRole('button', { name: 'Dismiss notification: Heads up' }));
    expect(screen.queryByText('Heads up')).not.toBeInTheDocument();
  });

  it('keeps only the newest toasts once the stack is full', () => {
    const notify = renderToast({ title: 'Update' }, 2);

    notify();
    notify();
    notify();
    expect(screen.getAllByText('Update')).toHaveLength(2);
  });
});
