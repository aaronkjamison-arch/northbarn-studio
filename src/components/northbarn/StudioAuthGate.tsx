import { useCallback, useEffect, useState, type FormEvent, type ReactNode } from 'react';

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
  const [loginError, setLoginError] = useState<string | null>(null);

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
    const trimmed = tokenInput.trim();
    if (!trimmed) {
      setLoginError('Enter your studio access token.');
      return;
    }

    setSubmitting(true);
    setLoginError(null);
    try {
      const res = await fetch('/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'same-origin',
        body: JSON.stringify({ token: trimmed }),
      });
      const result = await parseLoginResponse(res);
      if (!result.authenticated) {
        setLoginError(result.error || 'Invalid access token.');
        return;
      }
      setTokenInput('');
      setAuthenticated(true);
    } catch (err: unknown) {
      setLoginError(
        err instanceof Error ? err.message : 'Sign-in request failed.'
      );
    } finally {
      setSubmitting(false);
    }
  };

  if (checking) {
    return (
      <div className="min-h-screen w-full bg-[#0B0E14] text-[#F4F4F5] flex items-center justify-center p-6">
        <div className="flex items-center gap-3 text-xs text-[#A1A1AA]">
          <span
            aria-hidden="true"
            className="inline-block h-2.5 w-2.5 rounded-full bg-[#F59E0B] animate-pulse motion-reduce:animate-none"
          />
          <span>Connecting to North Barn Studio Hub…</span>
        </div>
      </div>
    );
  }

  if (statusError) {
    return (
      <div className="min-h-screen w-full bg-[#0B0E14] text-[#F4F4F5] flex items-center justify-center p-6">
        <div className="w-full max-w-md rounded-2xl bg-[#111116] border border-[#252530] p-6 shadow-2xl space-y-4">
          <div className="inline-flex items-center px-2.5 py-1 rounded-lg bg-[#F59E0B]/15 border border-[#F59E0B]/50 text-[#FEF3C7] text-xs font-extrabold tracking-wide">
            NB · North Barn Studio
          </div>
          <h1 className="text-lg font-bold text-[#F4F4F5]">
            Studio Server Unreachable
          </h1>
          <p className="text-sm text-[#A1A1AA]">{statusError}</p>
          <button
            type="button"
            onClick={() => void checkStatus()}
            className="w-full h-10 rounded-lg bg-[#F59E0B] hover:bg-[#D97706] text-[#09090B] text-sm font-bold transition-colors"
          >
            Retry Connection
          </button>
        </div>
      </div>
    );
  }

  if (authEnabled && !authenticated) {
    return (
      <div className="min-h-screen w-full bg-[#0B0E14] text-[#F4F4F5] flex items-center justify-center p-6">
        <div className="w-full max-w-md rounded-2xl bg-[#111116] border border-[#252530] p-6 shadow-2xl space-y-5">
          <div className="space-y-2">
            <div className="inline-flex items-center px-2.5 py-1 rounded-lg bg-[#F59E0B]/15 border border-[#F59E0B]/50 text-[#FEF3C7] text-xs font-extrabold tracking-wide">
              NB · North Barn Studio
            </div>
            <h1 className="text-xl font-bold text-[#F4F4F5]">
              Studio Access Required
            </h1>
            <p className="text-sm text-[#A1A1AA]">
              This studio hub is protected. Enter your{' '}
              <code className="px-1.5 py-0.5 rounded bg-[#17171F] border border-[#252530] text-[#FEF3C7] text-xs">
                NORTHBARN_API_TOKEN
              </code>{' '}
              to start an authenticated browser session.
            </p>
          </div>

          <form onSubmit={(e) => void handleSubmit(e)} className="space-y-4">
            <div className="space-y-1.5">
              <label
                htmlFor="northbarn-access-token"
                className="block text-xs font-semibold uppercase tracking-wider text-[#A1A1AA]"
              >
                Access Token
              </label>
              <div className="relative">
                <input
                  id="northbarn-access-token"
                  type={showToken ? 'text' : 'password'}
                  autoComplete="current-password"
                  autoFocus
                  value={tokenInput}
                  onChange={(e) => setTokenInput(e.target.value)}
                  placeholder="Paste NORTHBARN_API_TOKEN"
                  disabled={submitting}
                  className="w-full h-11 rounded-lg bg-[#09090B] border border-[#252530] focus:border-[#F59E0B] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#F59E0B] px-3 pr-16 text-sm text-[#F4F4F5] placeholder:text-[#52525B]"
                />
                <button
                  type="button"
                  onClick={() => setShowToken((prev) => !prev)}
                  className="absolute right-2 top-1/2 -translate-y-1/2 px-2 py-1 text-xs font-semibold text-[#A1A1AA] hover:text-[#F4F4F5]"
                >
                  {showToken ? 'Hide' : 'Show'}
                </button>
              </div>
            </div>

            {loginError && (
              <div
                role="alert"
                className="rounded-lg bg-red-500/10 border border-red-500/40 px-3 py-2 text-xs text-red-200"
              >
                {loginError}
              </div>
            )}

            <button
              type="submit"
              disabled={submitting}
              className="w-full h-11 rounded-lg bg-[#F59E0B] hover:bg-[#D97706] disabled:opacity-60 text-[#09090B] text-sm font-bold transition-colors"
            >
              {submitting ? 'Signing In…' : 'Sign In to Studio'}
            </button>
          </form>

          <p className="text-[11px] text-[#71717A]">
            Session credentials are stored exclusively in an{' '}
            <code className="text-[#A1A1AA]">HttpOnly</code>,{' '}
            <code className="text-[#A1A1AA]">SameSite=Strict</code> cookie.
          </p>
        </div>
      </div>
    );
  }

  return <>{children}</>;
}
