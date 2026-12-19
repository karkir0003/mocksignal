import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, act, renderHook } from '@testing-library/react';
import { ToastProvider, useToast, ToastType } from '../../components/common/Toast';

function ToastTrigger({ type, title, message }: { type: ToastType; title: string; message?: string }) {
  const toast = useToast();
  return (
    <button type="button" onClick={() => toast[type](title, message)}>
      trigger-{type}
    </button>
  );
}

function renderWithTrigger(type: ToastType, title: string, message?: string) {
  return render(
    <ToastProvider>
      <ToastTrigger type={type} title={title} message={message} />
    </ToastProvider>
  );
}

describe('Toast', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('renders children without any toasts initially', () => {
    render(
      <ToastProvider>
        <p>app content</p>
      </ToastProvider>
    );
    expect(screen.getByText('app content')).toBeDefined();
    expect(screen.queryByRole('button')).toBeNull();
  });

  it.each<[ToastType, string]>([
    ['success', 'border-emerald-200'],
    ['error', 'border-rose-200'],
    ['info', 'border-blue-200'],
  ])('shows a %s toast with title, message and matching accent', (type, borderClass) => {
    renderWithTrigger(type, `${type} title`, `${type} details`);

    fireEvent.click(screen.getByText(`trigger-${type}`));

    const title = screen.getByText(`${type} title`);
    expect(screen.getByText(`${type} details`)).toBeDefined();
    const card = title.closest('div.pointer-events-auto') as HTMLElement;
    expect(card.className).toContain(borderClass);
  });

  it('omits the message line when no message is given', () => {
    renderWithTrigger('success', 'Saved');
    fireEvent.click(screen.getByText('trigger-success'));

    const card = screen.getByText('Saved').closest('div.pointer-events-auto') as HTMLElement;
    expect(card.querySelectorAll('p')).toHaveLength(1);
  });

  it('stacks multiple toasts', () => {
    renderWithTrigger('info', 'Heads up');
    fireEvent.click(screen.getByText('trigger-info'));
    fireEvent.click(screen.getByText('trigger-info'));

    expect(screen.getAllByText('Heads up')).toHaveLength(2);
  });

  it('auto-dismisses after 4.5 seconds', () => {
    renderWithTrigger('success', 'Published');
    fireEvent.click(screen.getByText('trigger-success'));

    act(() => {
      vi.advanceTimersByTime(4499);
    });
    expect(screen.queryByText('Published')).not.toBeNull();

    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(screen.queryByText('Published')).toBeNull();
  });

  it('dismisses immediately when the close button is clicked', () => {
    renderWithTrigger('error', 'Failed to save', 'Try again');
    fireEvent.click(screen.getByText('trigger-error'));

    const card = screen.getByText('Failed to save').closest('div.pointer-events-auto') as HTMLElement;
    fireEvent.click(card.querySelector('button') as HTMLButtonElement);

    expect(screen.queryByText('Failed to save')).toBeNull();
  });

  it('exposes a generic toast(type, ...) dispatcher', () => {
    const { result } = renderHook(() => useToast(), { wrapper: ToastProvider });

    act(() => {
      result.current.toast('error', 'Generic error');
    });

    expect(screen.getByText('Generic error')).toBeDefined();
  });

  it('throws when useToast is used outside a ToastProvider', () => {
    const consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    expect(() => renderHook(() => useToast())).toThrow('useToast must be used within a ToastProvider');
    consoleSpy.mockRestore();
  });
});
