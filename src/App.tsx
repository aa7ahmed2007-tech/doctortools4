import React from 'react';
import { BrowserRouter, Routes, Route, Navigate } from 'react-router-dom';
import Layout from './components/layout/Layout';
import Dashboard from './pages/Dashboard';
import Inventory from './pages/Inventory';
import Customers from './pages/Customers';
import Suppliers from './pages/Suppliers';
import Invoices from './pages/Invoices';
import AuditLog from './pages/AuditLog';
import Settings from './pages/Settings';
import Login from './pages/Login';
import { AuthProvider, useAuth } from './context/AuthContext';
import { AppDataProvider } from './context/AppDataContext';
import { ThemeProvider } from './context/ThemeContext';

function FullScreenSpinner() {
  return (
    <div className="min-h-screen flex items-center justify-center bg-[#F5F8FF] dark:bg-[#090712]">
      <div className="w-8 h-8 border-4 border-[#5496FA] border-t-transparent rounded-full animate-spin" />
    </div>
  );
}

function ProtectedRoute({ children }: { children: React.ReactNode }) {
  const { isAuthenticated, authReady, membershipReady, hasStoreAccess } = useAuth();
  if (!authReady || (isAuthenticated && !membershipReady)) {
    return <FullScreenSpinner />;
  }
  if (!isAuthenticated || !hasStoreAccess) return <Navigate to="/login" replace />;
  return <>{children}</>;
}

function AppRoutes() {
  const { isAuthenticated, authReady, membershipReady, hasStoreAccess } = useAuth();
  if (!authReady || (isAuthenticated && !membershipReady)) {
    return <FullScreenSpinner />;
  }
  return (
    <Routes>
      <Route path="/login" element={isAuthenticated && hasStoreAccess ? <Navigate to="/" replace /> : <Login />} />
      
      <Route path="/" element={<ProtectedRoute><Layout /></ProtectedRoute>}>
        <Route index element={<Dashboard />} />
        <Route path="invoices" element={<Invoices />} />
        <Route path="inventory" element={<Inventory />} />
        <Route path="customers" element={<Customers />} />
        <Route path="suppliers" element={<Suppliers />} />
        <Route path="audit-log" element={<AuditLog />} />
        <Route path="backup" element={<Settings initialTab="backup" />} />
        <Route path="settings" element={<Settings initialTab="profile" />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Route>
    </Routes>
  );
}

export default function App() {
  return (
    <BrowserRouter>
      <ThemeProvider>
        <AuthProvider>
          <AppDataProvider>
            <AppRoutes />
          </AppDataProvider>
        </AuthProvider>
      </ThemeProvider>
    </BrowserRouter>
  );
}
