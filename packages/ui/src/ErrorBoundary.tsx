import { Component, type ErrorInfo, type ReactNode } from 'react';

type BoundaryState = {
  failed: boolean;
  error: string | null;
  componentStack: string | null;
};

/**
 * Catches a React render crash and exposes its diagnostic message.
 * The previous fallback hid the exception, making production-only crashes
 * impossible to distinguish from API/authentication failures.
 */
export class ErrorBoundary extends Component<
  {
    children: ReactNode;
    appName: string;
    onError?: (error: Error, where: string, extra: Record<string, string>) => void;
  },
  BoundaryState
> {
  state: BoundaryState = {
    failed: false,
    error: null,
    componentStack: null,
  };

  static getDerivedStateFromError(error: Error): Partial<BoundaryState> {
    return {
      failed: true,
      error: `${error?.name || 'Error'}: ${error?.message || String(error)}`,
    };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    const componentStack = info.componentStack ?? '';
    console.error(`[${this.props.appName}] React render crash`, error, componentStack);
    this.setState({
      error: `${error?.name || 'Error'}: ${error?.message || String(error)}`,
      componentStack,
    });
    this.props.onError?.(error, 'render', {
      component: componentStack.split('\n')[1]?.trim().slice(0, 120) ?? '',
    });
  }

  render() {
    if (!this.state.failed) return this.props.children;

    return (
      <main className="auth">
        <div className="auth-card stack" role="alert">
          <h1>Something went wrong</h1>
          <p className="hint">
            {this.props.appName} hit a runtime error while rendering. Your saved work has not been cleared.
            Share the technical details below so the cause can be fixed.
          </p>
          <details open>
            <summary>Technical details</summary>
            <pre style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', fontSize: '0.8rem', maxHeight: '42vh', overflow: 'auto' }}>
              {this.state.error || 'No error message was provided by the browser.'}
              {this.state.componentStack ? `\n\nReact component stack:${this.state.componentStack}` : ''}
            </pre>
          </details>
          <button className="btn primary" onClick={() => location.reload()}>
            Reload {this.props.appName}
          </button>
        </div>
      </main>
    );
  }
}
