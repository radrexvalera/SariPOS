import { lazy, Suspense } from 'react';
import { Navigate, Route, Routes } from 'react-router-dom';
import { useAuth } from './context';
import { Loading } from './components/ui';
import Layout from './Layout';
import Login from './pages/Login';
import { Welcome, Join, Card } from './pages/Welcome';
import Account from './pages/Account';

const Register = lazy(() => import('./pages/pos/Register'));
const Receipts = lazy(() => import('./pages/pos/Receipts'));
const Shift = lazy(() => import('./pages/pos/Shift'));
const MyTime = lazy(() => import('./pages/pos/MyTime'));
const TimeClock = lazy(() => import('./pages/TimeClock'));
const Dashboard = lazy(() => import('./pages/admin/Dashboard'));
const Items = lazy(() => import('./pages/admin/Items'));
const Categories = lazy(() => import('./pages/admin/Categories'));
const Modifiers = lazy(() => import('./pages/admin/Modifiers'));
const Discounts = lazy(() => import('./pages/admin/Discounts'));
const Inventory = lazy(() => import('./pages/admin/Inventory'));
const Customers = lazy(() => import('./pages/admin/Customers'));
const Shifts = lazy(() => import('./pages/admin/Shifts'));
const Employees = lazy(() => import('./pages/admin/Employees'));
const Attendance = lazy(() => import('./pages/admin/Attendance'));
const Payroll = lazy(() => import('./pages/admin/Payroll'));
const PayrollRun = lazy(() => import('./pages/admin/PayrollRun'));
const Settings = lazy(() => import('./pages/admin/Settings'));
const PrinterSetup = lazy(() => import('./pages/PrinterSetup'));
const Landlord = lazy(() => import('./pages/landlord/Landlord'));

function Guard({ role, children }) {
  const { can } = useAuth();
  return can(role) ? children : <Navigate to="/" replace />;
}

function Message({ title, children }) {
  return <Card title={title}><div className="space-y-4 text-sm text-slate-600">{children}</div></Card>;
}

export default function App() {
  const { loading, error, me, store, user, isAdmin, via, reload, signOut, leaveStore } = useAuth();
  if (error === 'config') {
    return (
      <Message title="Almost there">
        <p>SariPOS is not connected to its database yet. Set <code>VITE_SUPABASE_URL</code> and <code>VITE_SUPABASE_ANON_KEY</code> (in <code>.env.local</code>, or in the Netlify site settings) and build again.</p>
      </Message>
    );
  }
  if (loading) return <div className="flex h-full items-center justify-center"><Loading /></div>;
  if (error && !me) {
    return (
      <Message title="Cannot connect">
        <p>{error}</p>
        <button className="btn-primary w-full" onClick={reload}>Try again</button>
      </Message>
    );
  }

  const common = [
    <Route key="account" path="/account" element={<Account />} />,
    <Route key="join" path="/join/:code" element={<Join />} />,
    <Route key="landlord" path="/landlord/*" element={isAdmin && via === 'account' ? <Landlord /> : <Navigate to="/account" replace />} />,
  ];

  return (
    <Suspense fallback={<Loading />}>
      <Routes>
        {common}
        {!store ? (
          <Route path="*" element={isAdmin && via === 'account' ? <Navigate to="/landlord" replace /> : <Welcome />} />
        ) : !store.active ? (
          <Route path="*" element={
            <Message title={store.name}>
              <p>This store is suspended. Please contact your landlord.</p>
              {via === 'account' ? <button className="btn-secondary w-full" onClick={signOut}>Sign out</button>
                : <button className="btn-secondary w-full" onClick={leaveStore}>Unlink this device</button>}
            </Message>
          } />
        ) : (
          /* The time clock kiosk works without anyone logged in. */
          <Route path="/timeclock" element={<TimeClock />} />
        )}
        {!store?.active ? null : !user ? (
          <Route path="*" element={<Login />} />
        ) : (
          <Route element={<Layout />}>
            <Route index element={<Register />} />
            <Route path="receipts" element={<Receipts />} />
            <Route path="shift" element={<Shift />} />
            <Route path="my-time" element={<MyTime />} />
            <Route path="customers" element={<Customers />} />
            <Route path="printer" element={<PrinterSetup />} />
            <Route path="admin" element={<Guard role="manager"><Dashboard /></Guard>} />
            <Route path="admin/items" element={<Guard role="manager"><Items /></Guard>} />
            <Route path="admin/categories" element={<Guard role="manager"><Categories /></Guard>} />
            <Route path="admin/modifiers" element={<Guard role="manager"><Modifiers /></Guard>} />
            <Route path="admin/discounts" element={<Guard role="manager"><Discounts /></Guard>} />
            <Route path="admin/inventory" element={<Guard role="manager"><Inventory /></Guard>} />
            <Route path="admin/shifts" element={<Guard role="manager"><Shifts /></Guard>} />
            <Route path="admin/employees" element={<Guard role="manager"><Employees /></Guard>} />
            <Route path="admin/attendance" element={<Guard role="manager"><Attendance /></Guard>} />
            <Route path="admin/payroll" element={<Guard role="owner"><Payroll /></Guard>} />
            <Route path="admin/payroll/:id" element={<Guard role="owner"><PayrollRun /></Guard>} />
            <Route path="admin/settings" element={<Guard role="owner"><Settings /></Guard>} />
            <Route path="*" element={<Navigate to="/" replace />} />
          </Route>
        )}
      </Routes>
    </Suspense>
  );
}
