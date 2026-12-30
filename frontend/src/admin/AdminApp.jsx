import React, { useState, useEffect } from 'react';
import AdminLayout from './AdminLayout';
import AdminLogin from './AdminLogin';
import AdminDashboard from './AdminDashboard';
import AdminOrders from './AdminOrders';
import AdminProducts from './AdminProducts';
import AdminInventory from './AdminInventory';
import AdminCustomers from './AdminCustomers';
import AdminPayments from './AdminPayments';
import AdminInvoices from './AdminInvoices';
import AdminReviews from './AdminReviews';
import { authApi } from '../services/authApi';
import { initRealtimeClient } from '../services/realtimeClient';
import { RefreshCw } from 'lucide-react';

const PAGE_TITLES = {
  '/admin/dashboard': 'Command Dashboard',
  '/admin/orders': 'Order Management',
  '/admin/products': 'Hardware Catalog',
  '/admin/inventory': 'Inventory & Stock Logistics',
  '/admin/customers': 'Driver Accounts',
  '/admin/payments': 'Payment Transaction Ledger',
  '/admin/invoices': 'Tax Invoices Archive',
  '/admin/reviews': 'Customer Reviews Moderation'
};

const ADMIN_PROFILE_CACHE_KEY = 'slidesociety_admin_profile';

function loadCachedAdminProfile() {
  try {
    const raw = sessionStorage.getItem(ADMIN_PROFILE_CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (parsed && parsed.role === 'ADMIN' && parsed.email) {
      return parsed;
    }
  } catch {}
  return null;
}

function saveCachedAdminProfile(user) {
  try {
    if (user && user.role === 'ADMIN') {
      sessionStorage.setItem(
        ADMIN_PROFILE_CACHE_KEY,
        JSON.stringify({
          id: user.id,
          email: user.email,
          fullName: user.fullName,
          role: user.role
        })
      );
    } else {
      sessionStorage.removeItem(ADMIN_PROFILE_CACHE_KEY);
    }
  } catch {}
}

export default function AdminApp({ onExitAdmin }) {
  const [currentRoute, setCurrentRoute] = useState(() => {
    const path = window.location.pathname;
    if (path.startsWith('/admin')) {
      return path === '/admin' ? '/admin/dashboard' : path;
    }
    return '/admin/dashboard';
  });

  const [currentUser, setCurrentUser] = useState(() => loadCachedAdminProfile());
  const [checkingAuth, setCheckingAuth] = useState(() => !loadCachedAdminProfile());
  const [selectedOrderId, setSelectedOrderId] = useState(null);
  const [visitedRoutes, setVisitedRoutes] = useState(() => new Set([currentRoute]));

  useEffect(() => {
    setVisitedRoutes((prev) => {
      if (prev.has(currentRoute)) return prev;
      const next = new Set(prev);
      next.add(currentRoute);
      return next;
    });
  }, [currentRoute]);

  // Synchronize route with browser history
  const navigate = (path) => {
    if (path === '/') {
      if (onExitAdmin) {
        onExitAdmin();
      } else {
        window.history.pushState(null, '', '/');
        window.location.href = '/';
      }
      return;
    }

    window.history.pushState(null, '', path);
    setCurrentRoute(path);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  useEffect(() => {
    const handlePopState = () => {
      const path = window.location.pathname;
      if (path.startsWith('/admin')) {
        setCurrentRoute(path === '/admin' ? '/admin/dashboard' : path);
      } else if (onExitAdmin) {
        onExitAdmin();
      }
    };

    window.addEventListener('popstate', handlePopState);
    const stopRealtime = initRealtimeClient();
    return () => {
      window.removeEventListener('popstate', handlePopState);
      stopRealtime();
    };
  }, [onExitAdmin]);

  // Check existing session on load (renders cached shell instantly, revalidates in background)
  const verifySession = async () => {
    const hasCached = Boolean(loadCachedAdminProfile());
    if (!hasCached) setCheckingAuth(true);
    try {
      const user = await authApi.getMe();
      if (user && user.role === 'ADMIN') {
        setCurrentUser(user);
        saveCachedAdminProfile(user);
        if (currentRoute === '/admin/login') {
          navigate('/admin/dashboard');
        }
      } else {
        setCurrentUser(null);
        saveCachedAdminProfile(null);
        if (currentRoute !== '/admin/login') {
          navigate('/admin/login');
        }
      }
    } catch (err) {
      setCurrentUser(null);
      saveCachedAdminProfile(null);
      if (currentRoute !== '/admin/login') {
        navigate('/admin/login');
      }
    } finally {
      setCheckingAuth(false);
    }
  };

  useEffect(() => {
    verifySession();
  }, []);

  const handleLoginSuccess = (user) => {
    setCurrentUser(user);
    saveCachedAdminProfile(user);
    navigate('/admin/dashboard');
  };

  const handleLogout = async () => {
    try {
      await authApi.logout();
    } catch (err) {
      // Ignored
    }
    setCurrentUser(null);
    saveCachedAdminProfile(null);
    navigate('/admin/login');
  };

  // Quick order inspector helper from Dashboard to Orders
  const handleViewOrder = (orderId) => {
    setSelectedOrderId(orderId);
    navigate('/admin/orders');
  };

  if (checkingAuth) {
    return (
      <div className="min-h-screen bg-slate-50 flex flex-col items-center justify-center space-y-3 text-slate-500 font-sans">
        <RefreshCw className="w-8 h-8 animate-spin text-[#e50914]" />
        <span className="text-xs uppercase tracking-wider text-slate-600 font-semibold">
          Authenticating Administrative Credentials...
        </span>
      </div>
    );
  }

  // Unauthenticated / Driver accounts -> Show Admin Login
  if (!currentUser || currentRoute === '/admin/login') {
    return (
      <AdminLogin
        onLoginSuccess={handleLoginSuccess}
        onNavigate={navigate}
      />
    );
  }

  const pageTitle = PAGE_TITLES[currentRoute] || 'Management Console';

  return (
    <AdminLayout
      currentRoute={currentRoute}
      onNavigate={navigate}
      currentUser={currentUser}
      onLogout={handleLogout}
      title={pageTitle}
    >
      {(currentRoute === '/admin/dashboard' || visitedRoutes.has('/admin/dashboard')) && (
        <div className={currentRoute === '/admin/dashboard' ? 'block' : 'hidden'}>
          <AdminDashboard
            onNavigate={navigate}
            onViewOrder={handleViewOrder}
            isActive={currentRoute === '/admin/dashboard'}
          />
        </div>
      )}

      {(currentRoute === '/admin/orders' || visitedRoutes.has('/admin/orders')) && (
        <div className={currentRoute === '/admin/orders' ? 'block' : 'hidden'}>
          <AdminOrders
            currentUser={currentUser}
            initialOrderId={selectedOrderId}
            isActive={currentRoute === '/admin/orders'}
          />
        </div>
      )}

      {(currentRoute === '/admin/products' || visitedRoutes.has('/admin/products')) && (
        <div className={currentRoute === '/admin/products' ? 'block' : 'hidden'}>
          <AdminProducts
            currentUser={currentUser}
            isActive={currentRoute === '/admin/products'}
          />
        </div>
      )}

      {(currentRoute === '/admin/inventory' || visitedRoutes.has('/admin/inventory')) && (
        <div className={currentRoute === '/admin/inventory' ? 'block' : 'hidden'}>
          <AdminInventory
            currentUser={currentUser}
            isActive={currentRoute === '/admin/inventory'}
          />
        </div>
      )}

      {(currentRoute === '/admin/customers' || visitedRoutes.has('/admin/customers')) && (
        <div className={currentRoute === '/admin/customers' ? 'block' : 'hidden'}>
          <AdminCustomers
            currentUser={currentUser}
            isActive={currentRoute === '/admin/customers'}
          />
        </div>
      )}

      {(currentRoute === '/admin/payments' || visitedRoutes.has('/admin/payments')) && (
        <div className={currentRoute === '/admin/payments' ? 'block' : 'hidden'}>
          <AdminPayments
            currentUser={currentUser}
            onNavigate={navigate}
          />
        </div>
      )}

      {(currentRoute === '/admin/invoices' || visitedRoutes.has('/admin/invoices')) && (
        <div className={currentRoute === '/admin/invoices' ? 'block' : 'hidden'}>
          <AdminInvoices
            currentUser={currentUser}
          />
        </div>
      )}

      {(currentRoute === '/admin/reviews' || visitedRoutes.has('/admin/reviews')) && (
        <div className={currentRoute === '/admin/reviews' ? 'block' : 'hidden'}>
          <AdminReviews
            currentUser={currentUser}
          />
        </div>
      )}
    </AdminLayout>
  );
}

