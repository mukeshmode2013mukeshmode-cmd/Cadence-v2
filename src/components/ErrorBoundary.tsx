import { Component, type ErrorInfo, type ReactNode } from 'react';

interface ErrorBoundaryProps {
  children: ReactNode;
}

interface ErrorBoundaryState {
  hasError: boolean;
  message: string;
}

export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  state: ErrorBoundaryState = {
    hasError: false,
    message: '',
  };

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return {
      hasError: true,
      message: error?.message || 'Unexpected rendering error.',
    };
  }

  componentDidCatch(_error: Error, _info: ErrorInfo) {
    // Errors are surfaced through fallback UI below
  }

  handleReload = () => {
    window.location.reload();
  };

  handleResetAndReload = () => {
    try {
      localStorage.removeItem('cadence.takes.v1');
      localStorage.removeItem('cadence.profiles.v1');
    } catch {
      // Ignore storage access errors
    }
    window.location.reload();
  };

  render() {
    if (this.state.hasError) {
      return (
        <div className="flex min-h-screen items-center justify-center bg-white px-6 text-[#0A0A0A]">
          <div className="w-full max-w-md rounded-2xl border border-[#E4E4E7] bg-[#FAFAFA] p-6 space-y-4">
            <h1 className="text-lg font-semibold tracking-tight">Something went wrong</h1>
            <p className="text-sm text-[#52525B]">{this.state.message}</p>
            <div className="flex items-center gap-2 pt-1">
              <button
                type="button"
                onClick={this.handleReload}
                className="h-9 rounded-lg bg-[#0A0A0A] px-4 text-sm font-medium text-white hover:bg-[#27272A] cursor-pointer"
              >
                Reload
              </button>
              <button
                type="button"
                onClick={this.handleResetAndReload}
                className="h-9 rounded-lg border border-[#E4E4E7] bg-white px-4 text-sm font-medium text-[#0A0A0A] hover:bg-[#F4F4F5] cursor-pointer"
              >
                Clear saved data &amp; reload
              </button>
            </div>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}
