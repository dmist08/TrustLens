import React from 'react';
import { BrowserRouter, Route, Routes } from 'react-router-dom';
import { Layout } from './components/Layout';
import { HomePage } from './pages/HomePage';
import { TrustLensProvider } from './state/TrustLensContext';

export const App: React.FC = () => {
  return (
    <BrowserRouter>
      <TrustLensProvider>
        <Layout>
          <Routes>
            <Route path="/" element={<HomePage />} />
            <Route path="/redact" element={<HomePage />} />
            <Route path="/evaluation" element={<HomePage />} />
            <Route path="/methodology" element={<HomePage />} />
            <Route path="*" element={<HomePage unknownRoute />} />
          </Routes>
        </Layout>
      </TrustLensProvider>
    </BrowserRouter>
  );
};

export default App;
