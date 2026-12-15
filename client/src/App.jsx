import React from 'react';
import { BrowserRouter, Routes, Route, Navigate } from 'react-router-dom';
import { AuthProvider } from './context/AuthContext';
import { SocketProvider } from './context/SocketContext';
import { ToastProvider } from './context/ToastContext';
import { ProtectedRoute } from './components/ProtectedRoute';
import { Layout } from './components/Layout';

import Login from './pages/Login';
import AuthCallback from './pages/AuthCallback';
import JobsList from './pages/JobsList';
import CreateJob from './pages/CreateJob';
import JobDetail from './pages/JobDetail';
import Stats from './pages/Stats';
import Account from './pages/Account';
import { ForgotPassword, ResetPassword, VerifyEmail } from './pages/AccountRecovery';
import {
  PrivacyPolicy,
  TermsOfService,
  CookiePolicy,
  RefundPolicy,
  ContactPage,
} from './pages/legal/Policies';
import { StorageNotice } from './components/StorageNotice';

export default function App() {
  return (
    <BrowserRouter>
      <AuthProvider>
        <SocketProvider>
          <ToastProvider>
            <Routes>
              {/* Public authentication routes */}
              <Route path="/login" element={<Login />} />
              <Route path="/forgot-password" element={<ForgotPassword />} />
              <Route path="/reset-password" element={<ResetPassword />} />
              <Route path="/verify-email" element={<VerifyEmail />} />
              <Route path="/auth/callback" element={<AuthCallback />} />

              {/* Public legal pages */}
              <Route path="/privacy" element={<PrivacyPolicy />} />
              <Route path="/terms" element={<TermsOfService />} />
              <Route path="/cookies" element={<CookiePolicy />} />
              <Route path="/refunds" element={<RefundPolicy />} />
              <Route path="/contact" element={<ContactPage />} />

              {/* Protected dashboard layout */}
              <Route
                element={
                  <ProtectedRoute>
                    <Layout />
                  </ProtectedRoute>
                }
              >
                <Route path="/" element={<Navigate to="/jobs" replace />} />
                <Route path="/jobs" element={<JobsList />} />
                <Route path="/jobs/new" element={<CreateJob />} />
                <Route path="/jobs/:id/edit" element={<CreateJob />} />
                <Route path="/jobs/:id" element={<JobDetail />} />
                <Route path="/stats" element={<Stats />} />
                <Route path="/account" element={<Account />} />
              </Route>

              {/* Fallback */}
              <Route path="*" element={<Navigate to="/jobs" replace />} />
            </Routes>
            <StorageNotice />
          </ToastProvider>
        </SocketProvider>
      </AuthProvider>
    </BrowserRouter>
  );
}
