import { Component, type ReactNode } from 'react';

/** Shows render crashes on screen instead of leaving a blank page. */
export class ErrorBoundary extends Component<
  { children: ReactNode; resetKey?: string },
  { error: Error | null }
> {
  state = { error: null as Error | null };

  static getDerivedStateFromError(error: Error) {
    return { error };
  }

  componentDidCatch(error: Error) {
    console.error('[Flora] Render crash:', error);
  }

  componentDidUpdate(prev: { resetKey?: string }) {
    // Navigating to another page clears the error.
    if (this.state.error && prev.resetKey !== this.props.resetKey) this.setState({ error: null });
  }

  render() {
    if (!this.state.error) return this.props.children;
    return (
      <div className="notice crash">
        <h2>Something broke on this page</h2>
        <pre>{String(this.state.error.stack || this.state.error)}</pre>
      </div>
    );
  }
}
