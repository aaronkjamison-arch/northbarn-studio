import { useCallback, useEffect, useState, type FormEvent, type ReactNode } from 'react';
import { FormField, useFieldValidation } from '../ui/FormField';
import { ToggleButton } from '../ui/ToggleButton';
import { StatusRegion } from '../ui/StatusRegion';

export interface AuthStatusResponse {
  authEnabled: boolean;
  authenticated: boolean;
}

export interface LoginResponseResult {
  authenticated: boolean;
  error?: string;
}

export function parseAuthStatusResponse(payload: unknown): AuthStatusResponse {
  if (payload === null || typeof payload !== 'object' || Array.isArray(payload)) {
    throw new Error('Malformed auth status response from NorthBarn Studio Hub.');
  }

  const record = payload as Record<string, unknown>;
  if (
    typeof record.authEnabled !== 'boolean' ||
    typeof record.authenticated !== 'boolean'
  ) {
    throw new Error('Malformed auth status response from NorthBarn Studio Hub.');
  }

  return {
    authEnabled: record.authEnabled,
    authenticated: record.authenticated,
  };
}

export async function parseLoginResponse(
  res: Pick<Response, 'ok' | 'status' | 'text'>
): Promise<LoginResponseResult> {
  const bodyText = await res.text();
  let parsed: unknown = null;
  let isJson = false;

  if (bodyText.trim().length > 0) {
    try {
      parsed = JSON.parse(bodyText);
      isJson = true;
    } catch {
      isJson = false;
    }
  }

  const record =
    isJson && parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : null;

  const serverError =
    record && typeof record.error === 'string' && record.error.trim().length > 0
      ? record.error.trim()
      : null;

  if (!res.ok) {
    if (serverError) {
      return { authenticated: false, error: serverError };
    }
    if (!isJson) {
      return {
        authenticated: false,
        error: `Sign-in failed with non-JSON response (HTTP ${res.status}).`,
      };
    }
    return {
      authenticated: false,
      error: `Sign-in failed (HTTP ${res.status}).`,
    };
  }

  if (!record || typeof record.authenticated !== 'boolean') {
    return {
      authenticated: false,
      error: isJson
        ? `Sign-in returned a malformed response (HTTP ${res.status}).`
        : `Sign-in returned a non-JSON response (HTTP ${res.status}).`,
    };
  }

  if (!record.authenticated) {
    return {
      authenticated: false,
      error: serverError || 'Invalid access token.',
    };
  }

  return { authenticated: true };
}

export interface StudioAuthGateProps {
  children: ReactNode;
}

export function StudioAuthGate({ children }: StudioAuthGateProps) {
  const [checking, setChecking] = useState(true);
  const [authEnabled, setAuthEnabled] = useState(false);
  const [authenticated, setAuthenticated] = useState(false);
  const [statusError, setStatusError] = useState<string | null>(null);

  const [tokenInput, setTokenInput] = useState('');
  const [showToken, setShowToken] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  const tokenValidation = useFieldValidation<HTMLInputElement>({
    validate: (value) =>
      value.trim().length > 0 ? null : 'Enter your studio access token.',
  });

  const checkStatus = useCallback(async () => {
    setChecking(true);
    setStatusError(null);
    try {
      const res = await fetch('/api/auth/status', {
        credentials: 'same-origin',
        cache: 'no-store',
      });
      if (!res.ok) {
        throw new Error(`Auth status check failed (HTTP ${res.status}).`);
      }
      const rawText = await res.text();
      let payload: unknown;
      try {
        payload = JSON.parse(rawText);
      } catch {
        throw new Error(
          `Auth status check returned a non-JSON response (HTTP ${res.status}).`
        );
      }
      const data = parseAuthStatusResponse(payload);
      setAuthEnabled(data.authEnabled);
      setAuthenticated(data.authenticated || !data.authEnabled);
    } catch (err: unknown) {
      setAuthenticated(false);
      setStatusError(
        err instanceof Error
          ? err.message
          : 'Unable to reach NorthBarn Studio Hub server.'
      );
    } finally {
      setChecking(false);
    }
  }, []);

  useEffect(() => {
    void checkStatus();
  }, [checkStatus]);

  const handleSubmit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!tokenValidation.validateOnSubmit(tokenInput)) {
      return;
    }
    const trimmed = tokenInput.trim();

    setSubmitting(true);
    tokenValidation.clearError();
    try {
      const res = await fetch('/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'same-origin',
        body: JSON.stringify({ token: trimmed }),
      });
      const result = await parseLoginResponse(res);
      if (!result.authenticated) {
        tokenValidation.setError(result.error || 'Invalid access token.', {
          focus: true,
        });
        return;
      }
      setTokenInput('');
      setAuthenticated(true);
    } catch (err: unknown) {
      tokenValidation.setError(
        err instanceof Error ? err.message : 'Sign-in request failed.',
        { focus: true }
      );
    } finally {
      setSubmitting(false);
    }
  };

  const showGateShell =
    checking || Boolean(statusError) || (authEnabled && !authenticated);

  if (showGateShell) {
    return (
      <main
        id="studio-main"
        tabIndex={-1}
        className="min-h-screen w-full bg-[var(--color-surface-canvas)] text-[var(--color-ink-primary)] flex flex-col items-center justify-center p-6"
      >
        <StatusRegion variant="status" collapseWhenEmpty>
          {checking && (
            <div className="flex items-center gap-3 text-xs text-[var(--color-text-muted)]">
              <span
                aria-hidden="true"
                className="inline-block h-2.5 w-2.5 rounded-full bg-[var(--color-accent-container)] animate-pulse motion-reduce:animate-none"
              />
              <span>Connecting to North Barn Studio Hub…</span>
            </div>
          )}
        </StatusRegion>

        <StatusRegion variant="alert" collapseWhenEmpty>
          {!checking && statusError && (
            <div className="w-full max-w-md rounded-2xl bg-[var(--color-surface-low)] border border-[var(--border-hairline)] p-6 shadow-2xl space-y-4">
              <div className="inline-flex items-center px-2.5 py-1 rounded-lg bg-[var(--color-accent-amber-bg)] border border-[var(--color-accent-container)]/50 text-[var(--color-accent-amber-ink)] text-xs font-extrabold tracking-wide">
                NB · North Barn Studio
              </div>
              <h1 className="text-lg font-bold text-[var(--color-ink-primary)]">
                Studio Server Unreachable
              </h1>
              <p className="text-sm text-[var(--color-text-muted)]">
                {statusError}
              </p>
              <button
                type="button"
                onClick={() => void checkStatus()}
                className="w-full min-h-[44px] rounded-lg bg-[var(--color-accent-container)] hover:brightness-105 text-[var(--color-accent-amber-on-fill)] text-sm font-bold transition-all focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-accent-sky)]"
              >
                Retry Connection
              </button>
            </div>
          )}
        </StatusRegion>

        {!checking && !statusError && authEnabled && !authenticated && (
          <div className="w-full max-w-md rounded-2xl bg-[var(--color-surface-low)] border border-[var(--border-hairline)] p-6 shadow-2xl space-y-5">
            <div className="space-y-2">
              <div className="inline-flex items-center px-2.5 py-1 rounded-lg bg-[var(--color-accent-amber-bg)] border border-[var(--color-accent-container)]/50 text-[var(--color-accent-amber-ink)] text-xs font-extrabold tracking-wide">
                NB · North Barn Studio
              </div>
              <h1 className="text-xl font-bold text-[var(--color-ink-primary)]">
                Studio Access Required
              </h1>
              <p className="text-sm text-[var(--color-text-muted)]">
                This studio hub is protected. Enter your{' '}
                <code className="px-1.5 py-0.5 rounded bg-[var(--color-surface-container)] border border-[var(--border-hairline)] text-[var(--color-accent-amber-ink)] text-xs">
                  NORTHBARN_API_TOKEN
                </code>{' '}
                to start an authenticated browser session.
              </p>
            </div>

            <form
              noValidate
              onSubmit={(e) => void handleSubmit(e)}
              className="space-y-4"
            >
              <FormField
                id="northbarn-access-token"
                label="Access Token"
                labelClassName="block text-xs font-semibold uppercase tracking-wider text-[var(--color-text-muted)]"
                required
                error={tokenValidation.error}
                errorTextClassName="rounded-lg bg-[var(--color-status-danger-bg)] border border-[var(--color-status-danger)]/50 px-3 py-2 text-xs text-[var(--color-status-danger-ink)]"
              >
                {(controlProps) => (
                  <div className="relative flex items-center">
                    <input
                      ref={tokenValidation.inputRef}
                      {...controlProps}
                      type={showToken ? 'text' : 'password'}
                      autoComplete="current-password"
                      autoFocus
                      value={tokenInput}
                      onChange={(e) => {
                        setTokenInput(e.target.value);
                        if (tokenValidation.error) tokenValidation.clearError();
                      }}
                      placeholder="Paste NORTHBARN_API_TOKEN"
                      disabled={submitting}
                      className="w-full min-h-[44px] rounded-lg bg-[var(--color-surface-lowest)] border border-border-control focus:border-[var(--color-accent-container)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-accent-sky)] px-3 pr-20 text-sm text-[var(--color-ink-primary)] placeholder:text-[var(--color-text-placeholder)]"
                    />
                    <ToggleButton
                      pressed={showToken}
                      aria-label="Show access token"
                      onClick={() => setShowToken((prev) => !prev)}
                      className="absolute right-0.5 top-1/2 -translate-y-1/2 min-h-[44px] min-w-[44px] px-2.5 rounded-md text-xs font-semibold text-[var(--color-text-muted)] hover:text-[var(--color-ink-primary)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-accent-sky)]"
                    >
                      {showToken ? 'Show ✓' : 'Show'}
                    </ToggleButton>
                  </div>
                )}
              </FormField>

              <button
                type="submit"
                disabled={submitting}
                className="w-full min-h-[44px] rounded-lg bg-[var(--color-accent-container)] hover:brightness-105 disabled:opacity-60 text-[var(--color-accent-amber-on-fill)] text-sm font-bold transition-all focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-accent-sky)]"
              >
                {submitting ? 'Signing In…' : 'Sign In to Studio'}
              </button>
            </form>

            <p className="text-[11px] text-[var(--color-text-muted)]">
              Session credentials are stored exclusively in an{' '}
              <code className="text-[var(--color-ink-soft)]">HttpOnly</code>,{' '}
              <code className="text-[var(--color-ink-soft)]">SameSite=Strict</code> cookie.
            </p>
          </div>
        )}
      </main>
    );
  }

  return <>{children}</>;
}
