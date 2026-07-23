import { Component, type ErrorInfo, type ReactNode } from "react";
import { Home, RotateCcw, TriangleAlert } from "lucide-react";

interface Props {
  children: ReactNode;
}

interface State {
  hasError: boolean;
  message: string;
}

/**
 * 全局错误边界：某个页面渲染抛错时不再整片白屏，
 * 显示友好提示 + 重试/回首页，并把错误打到控制台。
 */
export class ErrorBoundary extends Component<Props, State> {
  state: State = { hasError: false, message: "" };

  static getDerivedStateFromError(error: Error): State {
    return { hasError: true, message: error.message };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error("[ErrorBoundary]", error, info.componentStack);
  }

  private reset = () => {
    this.setState({ hasError: false, message: "" });
  };

  render() {
    if (this.state.hasError) {
      return (
        <div className="error-boundary">
          <div className="eb-card">
            <div className="eb-icon" aria-hidden="true">
              <TriangleAlert size={26} />
            </div>
            <h2>页面出了点问题</h2>
            <p>{this.state.message || "当前页面暂时无法显示，请重试或返回首页。"}</p>
            <div className="eb-actions">
              <button className="eb-btn primary" onClick={this.reset}>
                <RotateCcw size={16} />
                重试
              </button>
              <a className="eb-btn" href="/">
                <Home size={16} />
                回首页
              </a>
            </div>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}
