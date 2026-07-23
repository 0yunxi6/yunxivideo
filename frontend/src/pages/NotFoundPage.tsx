import { Film, Home } from "lucide-react";
import { Link } from "react-router-dom";

export function NotFoundPage() {
  return (
    <section className="not-found-page" aria-labelledby="not-found-title">
      <div className="not-found-art" aria-hidden="true" />
      <div className="not-found-copy">
        <span className="not-found-code">404</span>
        <h1 id="not-found-title">走错片场了</h1>
        <p>这个页面已经下线，或地址发生了变化。</p>
        <div className="not-found-actions">
          <Link className="not-found-primary" to="/">
            <Home size={17} />
            回到首页
          </Link>
          <Link className="not-found-secondary" to="/?channel=movie">
            <Film size={17} />
            浏览电影
          </Link>
        </div>
      </div>
    </section>
  );
}
