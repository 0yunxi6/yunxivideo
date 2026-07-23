import React, { Suspense, lazy, useEffect } from "react";
import { createRoot, type Root } from "react-dom/client";
import {
  BrowserRouter,
  Route,
  Routes,
  useLocation,
} from "react-router-dom";
import { AuthProvider } from "./auth-context";
import { ProtectedRoute } from "./protected-route";
import { ErrorBoundary } from "./components/ErrorBoundary";
import { AppLayout } from "./components/AppLayout";
import { LoginPage } from "./pages/LoginPage";
import { RegisterPage } from "./pages/RegisterPage";
import "./styles.css";
import "./product-ui.css";

// 路由级懒加载：首屏只加载首页，播放页(含 hls.js)等按需加载，显著减小首包
const HomePage = lazy(() =>
  import("./pages/HomePage").then((m) => ({ default: m.HomePage })),
);
const DetailPage = lazy(() =>
  import("./pages/DetailPage").then((m) => ({ default: m.DetailPage })),
);
const PlayPage = lazy(() =>
  import("./pages/PlayPage").then((m) => ({ default: m.PlayPage })),
);
const HistoryPage = lazy(() =>
  import("./pages/HistoryPage").then((m) => ({ default: m.HistoryPage })),
);
const FavoritesPage = lazy(() =>
  import("./pages/FavoritesPage").then((m) => ({ default: m.FavoritesPage })),
);
const ProfilePage = lazy(() =>
  import("./pages/ProfilePage").then((m) => ({ default: m.ProfilePage })),
);
const AdminPage = lazy(() =>
  import("./pages/AdminPage").then((m) => ({ default: m.AdminPage })),
);
const DownloadPage = lazy(() =>
  import("./pages/DownloadPage").then((m) => ({ default: m.DownloadPage })),
);
const NotFoundPage = lazy(() =>
  import("./pages/NotFoundPage").then((m) => ({ default: m.NotFoundPage })),
);

function PageFallback() {
  return (
    <div className="page-fallback-shell">
      <section className="hero hero-banner hero-skeleton skeleton-box">
        <div className="fallback-hero-copy">
          <div className="skeleton-line fallback-title-line" />
          <div className="skeleton-line fallback-copy-line" />
          <div className="skeleton-line fallback-copy-line short" />
        </div>
      </section>
      <div className="media-grid">
        {Array.from({ length: 14 }).map((_, index) => (
          <div className="media-card skeleton-card" key={index}>
            <div className="media-poster skeleton-box" />
            <div className="media-meta">
              <div className="skeleton-line skeleton-line-lg" />
              <div className="skeleton-line skeleton-line-sm" />
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

function ScrollToTop() {
  const { pathname, search } = useLocation();

  useEffect(() => {
    window.scrollTo({ top: 0, left: 0, behavior: "auto" });
  }, [pathname, search]);

  return null;
}

function App() {
  return (
    <BrowserRouter>
      <ScrollToTop />
      <AuthProvider>
        <ErrorBoundary>
          <Suspense fallback={<PageFallback />}>
            <Routes>
              <Route path="/login" element={<LoginPage />} />
              <Route path="/register" element={<RegisterPage />} />
              <Route path="/download" element={<DownloadPage />} />

              <Route element={<AppLayout />}>
                <Route index element={<HomePage />} />
                <Route path="detail/:vodId" element={<DetailPage />} />
                <Route
                  path="play/:vodId"
                  element={<PlayPage />}
                />
                <Route
                  path="history"
                  element={
                    <ProtectedRoute>
                      <HistoryPage />
                    </ProtectedRoute>
                  }
                />
                <Route
                  path="favorites"
                  element={
                    <ProtectedRoute>
                      <FavoritesPage />
                    </ProtectedRoute>
                  }
                />
                <Route
                  path="profile"
                  element={
                    <ProtectedRoute>
                      <ProfilePage />
                    </ProtectedRoute>
                  }
                />
                <Route
                  path="admin"
                  element={
                    <ProtectedRoute requireAdmin>
                      <AdminPage />
                    </ProtectedRoute>
                  }
                />
                <Route path="*" element={<NotFoundPage />} />
              </Route>
            </Routes>
          </Suspense>
        </ErrorBoundary>
      </AuthProvider>
    </BrowserRouter>
  );
}

const rootElement = document.getElementById("root")!;
const hotRootKey = "__yunqiVideoRoot";
const hotWindow = window as Window & { [hotRootKey]?: Root };
const root = hotWindow[hotRootKey] ?? createRoot(rootElement);
hotWindow[hotRootKey] = root;

root.render(<App />);
