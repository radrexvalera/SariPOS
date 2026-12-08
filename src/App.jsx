import { lazy, Suspense } from 'react';
import { Navigate, Route, Routes } from 'react-router-dom';
import { useAuth } from './context';
import { Loading } from './components/ui';
import Layout from './Layout';
import Login from './pages/Login';
import { Welcome, Join, Card } from './pages/Welcome';
import Account from './pages/Account';
import Subscription from './pages/Subscription';

const Register = lazy(() => import('./pages/pos/Register'));
const Receipts = lazy(() => import('./pages/pos/Receipts'));
const Shift = lazy(() => import('./pages/pos/Shift'));
const MyTime = lazy(() => import('./pages/pos/MyTime'));
const TimeClock = lazy(() => import('./pages/TimeClock'));
const SetupGuide = lazy(() => import('./pages/SetupGuide'));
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
const Platform = lazy(() => import('./pages/platform/Platform'));
const CreateStore = lazy(() => import('./pages/CreateStore'));

function Guard({ role, children }) {
  const { can } = useAuth();
  return can(role) ? children : <Navigate to="/" replace />;
}

/** Time clock, attendance and payroll need a plan with HRIS. */
function Hris({ children, kiosk }) {
  const { hris, can, via } = useAuth();
  if (hris) return children;
  const body = (
    <>
      <p>The time clock, attendance and payroll come with the <b>POS + HRIS</b> plan. This store is on a plan without them.</p>
      {can('owner') && via === 'account'
        ? <a href="/subscription" className="btn-primary w-full">See plans</a>
        : <p>Ask the store owner to upgrade.</p>}
    </>
  );
  if (kiosk) return <Message title="Time clock">{body}</Message>;
  return <div className="mx-auto max-w-lg p-4 sm:p-6"><div className="card space-y-4 p-6 text-sm text-slate-600"><h1 className="text-lg font-bold text-slate-900">Not in your plan</h1>{body}</div></div>;
}

function Message({ title, children }) {
  return <Card title={title}><div className="space-y-4 text-sm text-slate-600">{children}</div></Card>;
}

export default function App() {
  const { loading, error, me, store, user, isAdmin, via, reload, signOut, leaveStore, blocked, level, accountEmail } = useAuth();
  if (error === 'config') {
    return (
      <Message title="Almost there">
        <p>SarapPOS is not connected to its database yet. Set <code>VITE_SUPABASE_URL</code> and <code>VITE_SUPABASE_ANON_KEY</code> (in <code>.env.local</code>, or in the Netlify site settings) and build again.</p>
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
    <Route key="platform" path="/platform/*" element={isAdmin && via === 'account' ? <Platform /> : <Navigate to="/account" replace />} />,
    <Route key="landlord" path="/landlord/*" element={<Navigate to="/platform" replace />} />,
  ];

  return (
    <Suspense fallback={<Loading />}>
      <Routes>
        {common}
        {!store ? (
          <Route path="*" element={isAdmin && via === 'account' ? <Navigate to="/platform" replace />
            : accountEmail ? <CreateStore /> : <Welcome />} />
        ) : !store.active ? (
          <Route path="*" element={
            <Message title={store.name}>
              <p>This store is suspended. Please contact SarapPOS.</p>
              {via === 'account' ? <button className="btn-secondary w-full" onClick={signOut}>Sign out</button>
                : <button className="btn-secondary w-full" onClick={leaveStore}>Unlink this device</button>}
            </Message>
          } />
        ) : blocked ? (
          /* Subscription ended: the database refuses store functions until it is paid. */
          <Route path="*" element={via === 'account' && level >= 3 ? (
            <div className="min-h-full bg-slate-50 p-4 sm:p-6">
              <div className="mx-auto max-w-3xl">
                <div className="mb-5 flex items-center gap-3">
                  <img src="/favicon.svg" alt="" className="h-9 w-9" />
                  <div className="min-w-0 flex-1">
                    <h1 className="truncate text-lg font-bold text-slate-900">{store.name}</h1>
                    <p className="text-sm text-red-700">Your SarapPOS subscription has ended. Your data is safe; pay to continue.</p>
                  </div>
                  <button className="btn-secondary btn-sm" onClick={signOut}>Sign out</button>
                </div>
                <Subscription embedded />
              </div>
            </div>
          ) : (
            <Message title={store.name}>
              <p>This store’s SarapPOS subscription has ended. The owner can renew it by signing in with their email.</p>
              {via === 'account' ? <button className="btn-secondary w-full" onClick={signOut}>Sign out</button>
                : <button className="btn-secondary w-full" onClick={signOut}>Log out</button>}
            </Message>
          )} />
        ) : (
          /* The time clock kiosk works without anyone logged in. */
          <Route path="/timeclock" element={<Hris kiosk><TimeClock /></Hris>} />
        )}
        {!store?.active || blocked ? null : !user ? (
          <Route path="*" element={<Login />} />
        ) : (
          <Route element={<Layout />}>
            <Route index element={<Register />} />
            <Route path="receipts" element={<Receipts />} />
            <Route path="shift" element={<Shift />} />
            <Route path="my-time" element={<Hris><MyTime /></Hris>} />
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
            <Route path="admin/attendance" element={<Guard role="manager"><Hris><Attendance /></Hris></Guard>} />
            <Route path="admin/payroll" element={<Guard role="owner"><Hris><Payroll /></Hris></Guard>} />
            <Route path="admin/payroll/:id" element={<Guard role="owner"><Hris><PayrollRun /></Hris></Guard>} />
            <Route path="admin/settings" element={<Guard role="owner"><Settings /></Guard>} />
            <Route path="subscription" element={<Guard role="owner"><Subscription /></Guard>} />
            <Route path="setup" element={<Guard role="owner"><SetupGuide /></Guard>} />
            <Route path="*" element={<Navigate to="/" replace />} />
          </Route>
        )}
      </Routes>
    </Suspense>
  );
}
