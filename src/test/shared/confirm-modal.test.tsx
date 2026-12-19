import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { ComponentProps } from 'react';
import { ConfirmModal } from '../../components/common/ConfirmModal';

type Props = ComponentProps<typeof ConfirmModal>;

function renderModal(overrides: Partial<Props> = {}) {
  const props: Props = {
    isOpen: true,
    title: 'Delete question?',
    description: 'This cannot be undone.',
    onConfirm: vi.fn(),
    onCancel: vi.fn(),
    ...overrides,
  };
  const utils = render(<ConfirmModal {...props} />);
  return { ...utils, props };
}

describe('ConfirmModal', () => {
  it('renders nothing when closed', () => {
    renderModal({ isOpen: false });
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('renders an accessible dialog portaled to document.body', () => {
    const { container } = renderModal();

    const dialog = screen.getByRole('dialog');
    expect(dialog.getAttribute('aria-modal')).toBe('true');
    expect(dialog.getAttribute('aria-labelledby')).toBe('confirm-modal-title');
    expect(document.getElementById('confirm-modal-title')?.textContent).toBe('Delete question?');
    expect(screen.getByText('This cannot be undone.')).toBeDefined();

    // Portaled out of the render container
    expect(container.contains(dialog)).toBe(false);
    expect(document.body.contains(dialog)).toBe(true);
  });

  it('uses default Confirm / Cancel labels', () => {
    renderModal();
    expect(screen.getByRole('button', { name: 'Confirm' })).toBeDefined();
    expect(screen.getByRole('button', { name: 'Cancel' })).toBeDefined();
  });

  it('uses custom labels when provided', () => {
    renderModal({ confirmLabel: 'Delete', cancelLabel: 'Keep it' });
    expect(screen.getByRole('button', { name: 'Delete' })).toBeDefined();
    expect(screen.getByRole('button', { name: 'Keep it' })).toBeDefined();
  });

  it('styles the confirm button as danger by default and primary when requested', () => {
    const { unmount } = renderModal();
    expect(screen.getByRole('button', { name: 'Confirm' }).className).toContain('bg-rose-600');
    unmount();

    renderModal({ variant: 'primary' });
    expect(screen.getByRole('button', { name: 'Confirm' }).className).toContain('bg-blue-600');
  });

  it('calls onConfirm when the confirm button is clicked', () => {
    const { props } = renderModal();
    fireEvent.click(screen.getByRole('button', { name: 'Confirm' }));
    expect(props.onConfirm).toHaveBeenCalledTimes(1);
    expect(props.onCancel).not.toHaveBeenCalled();
  });

  it('calls onCancel from the cancel button, close icon, backdrop, and Escape key', () => {
    const { props } = renderModal();

    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    fireEvent.click(screen.getByRole('button', { name: 'Close modal' }));
    fireEvent.click(screen.getByRole('dialog'));
    fireEvent.keyDown(window, { key: 'Escape' });

    expect(props.onCancel).toHaveBeenCalledTimes(4);
  });

  it('does not cancel when clicking inside the panel or pressing other keys', () => {
    const { props } = renderModal();

    fireEvent.click(screen.getByText('This cannot be undone.'));
    fireEvent.keyDown(window, { key: 'Enter' });

    expect(props.onCancel).not.toHaveBeenCalled();
  });

  it('shows a loading label and blocks every dismiss path while loading', () => {
    const { props } = renderModal({ isLoading: true, loadingLabel: 'Deleting...' });

    const confirm = screen.getByRole('button', { name: /Deleting\.\.\./ }) as HTMLButtonElement;
    expect(confirm.disabled).toBe(true);
    expect((screen.getByRole('button', { name: 'Cancel' }) as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByRole('button', { name: 'Close modal' }) as HTMLButtonElement).disabled).toBe(true);
    expect(screen.queryByRole('button', { name: 'Confirm' })).toBeNull();

    fireEvent.click(screen.getByRole('dialog'));
    fireEvent.keyDown(window, { key: 'Escape' });

    expect(props.onCancel).not.toHaveBeenCalled();
    expect(props.onConfirm).not.toHaveBeenCalled();
  });

  it('falls back to the default loading label', () => {
    renderModal({ isLoading: true });
    expect(screen.getByText('Working...')).toBeDefined();
  });

  it('removes the Escape listener once closed', () => {
    const { props, rerender } = renderModal();
    rerender(<ConfirmModal {...props} isOpen={false} />);

    fireEvent.keyDown(window, { key: 'Escape' });
    expect(props.onCancel).not.toHaveBeenCalled();
  });
});
