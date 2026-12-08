import React from 'react';

interface StudioErrorBoundaryProps {
  children: React.ReactNode;
}

interface StudioErrorBoundaryState {
  hasError: boolean;
  message: string;
}

export class StudioErrorBoundary extends React.Component<
  StudioErrorBoundaryProps,
  StudioErrorBoundaryState
> {
  constructor(props: StudioErrorBoundaryProps) {
    super(props);
    this.state = { hasError: false, message: '' };
  }

  static getDerivedStateFromError(error: unknown): StudioErrorBoundaryState {
    const message =
      error instanceof Error
        ? error.message
        : 'An unexpected studio runtime error occurred.';
    return { hasError: true, message };
  }

  override render() {
    if (this.state.hasError) {
      return (
        <div
          role="alert"
          className="min-h-screen bg-[#09090B] text-[#F4F4F5] flex items-center justify-center p-6"
        >
          <div className="max-w-lg w-full rounded-xl bg-[#111116] border border-[#252530] p-6 space-y-4">
            <h1 className="text-lg font-bold text-[#F4F4F5]">
              NorthBarn Studio Runtime Notice
            </h1>
            <p className="text-xs font-mono text-[#FCA5A5] break-words">
              {this.state.message}
            </p>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="min-h-[40px] px-4 rounded-lg bg-[#38BDF8] text-[#06131F] text-xs font-bold hover:bg-[#7DD3FC] transition-colors"
            >
              Reload NorthBarn Hub
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}
