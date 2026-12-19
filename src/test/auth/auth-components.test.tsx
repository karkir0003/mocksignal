import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { ComponentProps } from 'react';
import { AuthErrorBanner } from '../../components/auth/AuthErrorBanner';
import { GoogleSignInButton } from '../../components/auth/GoogleSignInButton';
import { MagicLinkForm } from '../../components/auth/MagicLinkForm';
import { MagicLinkSentView } from '../../components/auth/MagicLinkSentView';

describe('AuthErrorBanner', () => {
  it('renders nothing without an error', () => {
    const { container } = render(<AuthErrorBanner error={null} />);
    expect(container.innerHTML).toBe('');
  });

  it('renders the error title and message in an alert', () => {
    render(<AuthErrorBanner error={{ title: 'Link expired', message: 'Request a new magic link.' }} />);

    const alert = screen.getByRole('alert');
    expect(alert.textContent).toContain('Link expired');
    expect(alert.textContent).toContain('Request a new magic link.');
  });
});

describe('GoogleSignInButton', () => {
  it('calls onClick when enabled', () => {
    const onClick = vi.fn();
    render(<GoogleSignInButton onClick={onClick} disabled={false} />);

    fireEvent.click(screen.getByRole('button', { name: /Continue with Google/ }));
    expect(onClick).toHaveBeenCalledTimes(1);
  });

  it('is disabled and ignores clicks when disabled', () => {
    const onClick = vi.fn();
    render(<GoogleSignInButton onClick={onClick} disabled />);

    const button = screen.getByRole('button', { name: /Continue with Google/ }) as HTMLButtonElement;
    expect(button.disabled).toBe(true);
    fireEvent.click(button);
    expect(onClick).not.toHaveBeenCalled();
  });
});

describe('MagicLinkForm', () => {
  type Props = ComponentProps<typeof MagicLinkForm>;

  function renderForm(overrides: Partial<Props> = {}) {
    const props: Props = {
      email: '',
      onEmailChange: vi.fn(),
      onSubmit: vi.fn((e) => e.preventDefault()),
      isSubmitting: false,
      isConfigured: true,
      cooldownSeconds: 0,
      ...overrides,
    };
    render(<MagicLinkForm {...props} />);
    return props;
  }

  const emailInput = () => screen.getByLabelText('Email address') as HTMLInputElement;
  const submitButton = () => screen.getByRole('button') as HTMLButtonElement;

  it('renders a required email input bound to the email prop', () => {
    renderForm({ email: 'candidate@example.com' });

    expect(emailInput().type).toBe('email');
    expect(emailInput().required).toBe(true);
    expect(emailInput().value).toBe('candidate@example.com');
  });

  it('forwards typed email to onEmailChange', () => {
    const props = renderForm();
    fireEvent.change(emailInput(), { target: { value: 'a@b.co' } });
    expect(props.onEmailChange).toHaveBeenCalledWith('a@b.co');
  });

  it('shows "Send Magic Link" and submits in the idle state', () => {
    const props = renderForm({ email: 'a@b.co' });

    expect(submitButton().textContent).toContain('Send Magic Link');
    expect(submitButton().disabled).toBe(false);

    fireEvent.submit(submitButton().closest('form') as HTMLFormElement);
    expect(props.onSubmit).toHaveBeenCalledTimes(1);
  });

  it('shows a spinner label and disables input + button while submitting', () => {
    renderForm({ isSubmitting: true });

    expect(submitButton().textContent).toContain('Sending link...');
    expect(submitButton().disabled).toBe(true);
    expect(emailInput().disabled).toBe(true);
  });

  it('shows the resend countdown and disables only the button during cooldown', () => {
    renderForm({ cooldownSeconds: 42 });

    expect(submitButton().textContent).toContain('Resend Link (42s)');
    expect(submitButton().disabled).toBe(true);
    expect(emailInput().disabled).toBe(false);
  });

  it('disables input + button when Supabase is not configured', () => {
    renderForm({ isConfigured: false });

    expect(submitButton().disabled).toBe(true);
    expect(emailInput().disabled).toBe(true);
  });
});

describe('MagicLinkSentView', () => {
  type Props = ComponentProps<typeof MagicLinkSentView>;

  function renderView(overrides: Partial<Props> = {}) {
    const props: Props = {
      email: 'candidate@example.com',
      cooldownSeconds: 0,
      isSubmitting: false,
      onResend: vi.fn(),
      onChangeEmail: vi.fn(),
      ...overrides,
    };
    render(<MagicLinkSentView {...props} />);
    return props;
  }

  const resendButton = () => screen.getByRole('button', { name: /Resend/ }) as HTMLButtonElement;

  it('confirms the email the link was sent to', () => {
    renderView();
    expect(screen.getByText('Check your inbox')).toBeDefined();
    expect(screen.getByText('candidate@example.com')).toBeDefined();
  });

  it('allows resending once the cooldown has elapsed', () => {
    const props = renderView();

    expect(resendButton().textContent).toBe("Didn't receive the email? Resend link");
    fireEvent.click(resendButton());
    expect(props.onResend).toHaveBeenCalledTimes(1);
  });

  it('shows the countdown and blocks resending during cooldown', () => {
    const props = renderView({ cooldownSeconds: 15 });

    expect(resendButton().textContent).toBe('Resend link in 15s');
    expect(resendButton().disabled).toBe(true);
    fireEvent.click(resendButton());
    expect(props.onResend).not.toHaveBeenCalled();
  });

  it('blocks resending while a request is in flight', () => {
    renderView({ isSubmitting: true });
    expect(resendButton().disabled).toBe(true);
  });

  it('lets the user go back and use a different email', () => {
    const props = renderView({ cooldownSeconds: 15 });

    fireEvent.click(screen.getByRole('button', { name: /Use a different email/ }));
    expect(props.onChangeEmail).toHaveBeenCalledTimes(1);
  });
});
