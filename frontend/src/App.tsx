import React from 'react';
import { BrowserRouter, Link, Route, Routes } from 'react-router-dom';
import { Layout } from './components/Layout';
import { AnalyzerPage } from './pages/AnalyzerPage';
import { EvaluationPage } from './pages/EvaluationPage';
import { MethodologyPage } from './pages/MethodologyPage';
import { RedactComparePage } from './pages/RedactComparePage';
import { TrustLensProvider } from './state/TrustLensContext';

const NotFoundPage: React.FC = () => (
  <div className="card">
    <div className="card-body py-5 text-center">
      <h2 className="fs-3 fw-semibold mb-1">Page Not Found</h2>
      <p className="text-secondary small mb-3">
        The requested route does not exist in TrustLens.
      </p>
      <Link to="/" className="btn btn-primary">
        Go to Privacy Analyzer
      </Link>
    </div>
  </div>
);

export const App: React.FC = () => {
  return (
    <BrowserRouter>
      <TrustLensProvider>
        <Layout>
          <Routes>
            <Route path="/" element={<AnalyzerPage />} />
            <Route path="/redact" element={<RedactComparePage />} />
            <Route path="/evaluation" element={<EvaluationPage />} />
            <Route path="/methodology" element={<MethodologyPage />} />
            <Route path="*" element={<NotFoundPage />} />
          </Routes>
        </Layout>
      </TrustLensProvider>
    </BrowserRouter>
  );
};

export default App;
