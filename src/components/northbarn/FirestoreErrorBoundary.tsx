import React from 'react';

interface FirestoreErrorBoundaryProps {
  children: React.ReactNode;
}

interface FirestoreErrorBoundaryState {
  hasError: boolean;
  errorMessage: string;
}

export class FirestoreErrorBoundary extends React.Component<
  FirestoreErrorBoundaryProps,
  FirestoreErrorBoundaryState
> {
  constructor(props: FirestoreErrorBoundaryProps) {
    super(props);
    this.state = { hasError: false, errorMessage: '' };
  }

  static getDerivedStateFromError(error: unknown): FirestoreErrorBoundaryState {
    const raw = error instanceof Error ? error.message : String(error);
    return { hasError: true, errorMessage: raw };
  }

  render() {
    if (this.state.hasError) {
      let friendly = this.state.errorMessage;
      try {
        const parsed = JSON.parse(this.state.errorMessage) as {
          error?: string;
          operationType?: string;
          path?: string;
        };
        if (parsed.error) {
          friendly = `${parsed.error} (${parsed.operationType ?? 'op'} on ${parsed.path ?? 'database'})`;
        }
      } catch {
        // plain error message
      }

      return (
        <div className="min-h-screen bg-[#09090B] text-[#F4F4F5] flex items-center justify-center p-6">
          <div className="max-w-lg w-full rounded-xl bg-[#111116] border border-[#252530] p-6 space-y-4">
            <h1 className="text-lg font-bold text-[#F4F4F5]">
              Studio Workspace Recovery
            </h1>
            <p className="text-sm text-[#A1A1AA] break-words">{friendly}</p>
            <button
              type="button"
              onClick={() => this.setState({ hasError: false, errorMessage: '' })}
              className="min-h-[40px] px-4 py-2 rounded-lg bg-[#F59E0B] text-[#09090B] text-sm font-bold hover:bg-[#FBBF24] transition-colors"
            >
              Resume Studio Session
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}
