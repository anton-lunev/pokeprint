import { Component, Fragment, type ErrorInfo, type ReactNode } from 'react';
import { AlertTriangleIcon } from 'lucide-react';
import { Button } from '@/components/ui/button';

interface ErrorBoundaryProps {
  /** Shown in the fallback, e.g. "the sheets". */
  area: string;
  children: ReactNode;
}

interface ErrorBoundaryState {
  error: Error | null;
  /** Bumped on retry so the crashed subtree remounts instead of reusing the failed instance. */
  epoch: number;
}

/** Keeps a crash in one part of the window from blanking the whole app. */
export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  state: ErrorBoundaryState = { error: null, epoch: 0 };

  static getDerivedStateFromError(error: Error): Partial<ErrorBoundaryState> {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error(`PokéPrint: ${this.props.area} crashed`, error, info.componentStack);
  }

  private retry = () => {
    this.setState((state) => ({ error: null, epoch: state.epoch + 1 }));
  };

  render() {
    if (this.state.error) {
      return (
        <div
          role="alert"
          className="m-6 flex flex-col items-center gap-3 rounded-2xl border bg-card px-6 py-10 text-center"
        >
          <AlertTriangleIcon className="size-5 text-destructive" />
          <div>
            <p className="text-[14px] font-medium">Something went wrong in {this.props.area}.</p>
            <p className="mt-1 text-[12px] text-muted-foreground">{this.state.error.message}</p>
          </div>
          <Button size="xs" className="rounded-full px-4" onClick={this.retry}>
            Try again
          </Button>
        </div>
      );
    }
    return <Fragment key={this.state.epoch}>{this.props.children}</Fragment>;
  }
}
