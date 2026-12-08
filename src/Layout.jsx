import { Suspense, useEffect, useState } from 'react';
import { Link, NavLink, Outlet, useLocation } from 'react-router-dom';
import {
  ShoppingCart, Receipt, Wallet, BarChart3, Package, Tags, SlidersHorizontal, Percent, Boxes, Users, UserCog,
  CalendarClock, Banknote, Settings, ScanFace, LogOut, Menu, X, Clock, History, Printer, Building2, Mail, CreditCard, AlertTriangle, KeyRound, ListChecks,
} from 'lucide-react';
import { useAuth } from './context';
import { Loading } from './components/ui';
import { subscriptionMessage } from './pages/Subscription';
import PasswordDialog from './components/PasswordDialog';
import SyncPill from './components/SyncPill';
import { GuidePanel, GuideProvider, useGuide } from './setup/Guide';

const NAV = [
  { section: 'Sell', items: [
    { to: '/', label: 'Register', icon: ShoppingCart, role: 'cashier', end: true },
    { to: '/receipts', label: 'Receipts', icon: Receipt, role: 'cashier' },
    { to: '/shift', label: 'Shift & cash drawer', icon: Wallet, role: 'cashier' },
    { to: '/customers', label: 'Customers', icon: Users, role: 'cashier' },
  ] },
  { section: 'Back office', items: [
    { to: '/admin', label: 'Sales dashboard', icon: BarChart3, role: 'manager', end: true },
    { to: '/admin/shifts', label: 'Shift history', icon: History, role: 'manager' },
    { to: '/admin/items', label: 'Items', icon: Package, role: 'manager' },
    { to: '/admin/categories', label: 'Categories', icon: Tags, role: 'manager' },
    { to: '/admin/modifiers', label: 'Modifiers', icon: SlidersHorizontal, role: 'manager' },
    { to: '/admin/discounts', label: 'Deals & discounts', icon: Percent, role: 'manager' },
    { to: '/admin/inventory', label: 'Inventory', icon: Boxes, role: 'manager' },
  ] },
  { section: 'People', items: [
    { to: '/admin/employees', label: 'Employees', icon: UserCog, role: 'manager' },
    { to: '/admin/attendance', label: 'Attendance', icon: CalendarClock, role: 'manager', hris: true },
    { to: '/admin/payroll', label: 'Payroll', icon: Banknote, role: 'owner', hris: true },
    { to: '/my-time', label: 'My time card', icon: Clock, role: 'cashier', hris: true },
  ] },
  { section: 'Store', items: [
    { to: '/printer', label: 'Printer setup', icon: Printer, role: 'cashier' },
    { to: '/admin/settings', label: 'Settings', icon: Settings, role: 'owner' },
    { to: '/subscription', label: 'Subscription', icon: CreditCard, role: 'owner' },
    { to: '/setup', label: 'Setup guide', icon: ListChecks, role: 'owner' },
  ] },
];

/** Phones and tablets: the most used pages one tap away; "More" opens the full menu. */
function BottomNav({ can, onMore }) {
  const tabs = [
    { to: '/', label: 'Register', icon: ShoppingCart, role: 'cashier', end: true },
    { to: '/receipts', label: 'Receipts', icon: Receipt, role: 'cashier' },
    { to: '/shift', label: 'Shift', icon: Wallet, role: 'cashier' },
    can('manager') ? { to: '/admin', label: 'Sales', icon: BarChart3, role: 'manager', end: true }
      : { to: '/customers', label: 'Customers', icon: Users, role: 'cashier' },
  ].filter((t) => can(t.role));
  if (!tabs.length) return null;
  const cls = (active) => `flex flex-1 flex-col items-center gap-0.5 pb-1.5 pt-2 text-[11px] font-medium ${active ? 'text-brand-700' : 'text-slate-500'}`;
  return (
    <nav className="flex border-t border-slate-200 bg-white pb-[env(safe-area-inset-bottom)] lg:hidden" aria-label="Main">
      {tabs.map((t) => (
        <NavLink key={t.to} to={t.to} end={t.end} className={({ isActive }) => cls(isActive)}>
          {({ isActive }) => (<><t.icon size={22} strokeWidth={isActive ? 2.4 : 2} /> {t.label}</>)}
        </NavLink>
      ))}
      <button type="button" onClick={onMore} className={cls(false)}><Menu size={22} /> More</button>
    </nav>
  );
}

export default function Layout() {
  return <GuideProvider><Shell /></GuideProvider>;
}

/** Sidebar card while the store is still being set up. */
function SetupCard() {
  const g = useGuide();
  if (!g?.enabled || !g.progress || g.progress.hidden || !g.remaining.length) return null;
  const total = g.steps.length;
  const count = total - g.remaining.length;
  return (
    <button onClick={() => g.show(g.remaining[0].id)} className="mt-3 w-full rounded-xl bg-slate-800 p-3 text-left hover:bg-slate-700">
      <span className="flex items-center gap-2 text-sm font-semibold text-white"><ListChecks size={16} className="text-brand-400" /> Set up your store</span>
      <span className="mt-2 block h-1.5 overflow-hidden rounded-full bg-slate-700"><span className="block h-full rounded-full bg-brand-500" style={{ width: `${(count / total) * 100}%` }} /></span>
      <span className="mt-1.5 block truncate text-xs text-slate-400">{count} of {total} done · Next: {g.remaining[0].title}</span>
    </button>
  );
}

function Shell() {
  const { user, settings, signOut, can, isAdmin, via, store, subscription, hris } = useAuth();
  // Remind managers and owners as the end of the trial or paid period gets close.
  const due = subscription && can('manager') && (subscription.status === 'past_due'
    || (['trial', 'active'].includes(subscription.status) && subscription.days_left <= (subscription.status === 'trial' ? 5 : 3)));
  const location = useLocation();
  const isRegister = location.pathname === '/';
  const [open, setOpen] = useState(false);
  const [password, setPassword] = useState(false);
  useEffect(() => setOpen(false), [location.pathname]);

  const sidebar = (
    <aside className="flex h-full w-64 flex-col bg-slate-900 text-slate-300">
      <div className="flex items-center gap-3 px-5 py-4">
        <img src="/favicon.svg" alt="" className="h-8 w-8" />
        <div className="min-w-0">
          <p className="truncate font-semibold text-white">{settings?.store_name || store?.name}</p>
          <p className="text-xs text-slate-400">SarapPOS</p>
        </div>
        <button className="ml-auto rounded p-1 text-slate-400 hover:text-white lg:hidden" onClick={() => setOpen(false)} aria-label="Close menu"><X size={18} /></button>
      </div>
      <nav className="scroll-thin flex-1 overflow-y-auto px-3 pb-4">
        <SetupCard />
        {NAV.map((g) => {
          const items = g.items.filter((i) => can(i.role) && (hris || !i.hris));
          if (!items.length) return null;
          return (
            <div key={g.section} className="mt-4">
              <p className="px-3 pb-1 text-[11px] font-semibold uppercase tracking-wider text-slate-500">{g.section}</p>
              {items.map((i) => (
                <NavLink key={i.to} to={i.to} end={i.end}
                  className={({ isActive }) => `flex items-center gap-3 rounded-lg px-3 py-2 text-sm font-medium transition ${isActive ? 'bg-brand-600 text-white' : 'hover:bg-slate-800 hover:text-white'}`}>
                  <i.icon size={18} /> {i.label}
                </NavLink>
              ))}
            </div>
          );
        })}
        {user.role === 'owner' && via !== 'account' && (
          <Link to="/account" className="mt-4 flex gap-3 rounded-lg border border-slate-700 px-3 py-2.5 text-xs text-slate-400 hover:text-white">
            <Mail size={16} className="mt-0.5 shrink-0" />
            <span>Logged in with a PIN. <b className="text-slate-200">Sign in with email</b> for {hris ? "payroll, settings and devices" : "settings and devices"}.</span>
          </Link>
        )}
        {isAdmin && via === 'account' && (
          <Link to="/platform" className="mt-4 flex items-center gap-3 rounded-lg px-3 py-2 text-sm font-medium hover:bg-slate-800 hover:text-white">
            <Building2 size={18} /> Platform console
          </Link>
        )}
        {hris && <div className="mt-4">
          <a href="/timeclock" className="flex items-center gap-3 rounded-lg bg-slate-800 px-3 py-2.5 text-sm font-semibold text-white hover:bg-slate-700">
            <ScanFace size={18} /> Open Time Clock
          </a>
        </div>}
      </nav>
      <div className="px-4 pb-2"><SyncPill dark /></div>
      <div className="flex items-center gap-3 border-t border-slate-800 px-4 py-3">
        <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-slate-700 text-sm font-semibold text-white">
          {user.name.slice(0, 1).toUpperCase()}
        </div>
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-medium text-white">{user.name}</p>
          <p className="text-xs capitalize text-slate-400">{user.role}{via === 'account' ? ' · email' : ''}</p>
        </div>
        {via === 'account' && <button onClick={() => setPassword(true)} className="rounded-lg p-2 text-slate-400 hover:bg-slate-800 hover:text-white" title="Change password" aria-label="Change password"><KeyRound size={18} /></button>}
        <button onClick={signOut} className="rounded-lg p-2 text-slate-400 hover:bg-slate-800 hover:text-white" title={via === 'account' ? 'Sign out' : 'Log out (back to PIN screen)'} aria-label="Log out"><LogOut size={18} /></button>
      </div>
    </aside>
  );

  return (
    <div className="flex h-full">
      {/* Permanent sidebar on large screens, except on the register which needs the full width. */}
      {!isRegister && <div className="hidden lg:block">{sidebar}</div>}
      {open && (
        <div className="fixed inset-0 z-40 flex" onClick={(e) => e.target === e.currentTarget && setOpen(false)} style={{ background: 'rgb(15 23 42 / 0.5)' }}>
          {sidebar}
        </div>
      )}
      <div className="flex min-w-0 flex-1 flex-col">
        {!isRegister && (
          <header className="flex items-center gap-3 border-b border-slate-200 bg-white px-4 py-2.5 lg:hidden">
            <button onClick={() => setOpen(true)} className="rounded-lg p-1.5 hover:bg-slate-100" aria-label="Open menu"><Menu size={20} /></button>
            <span className="min-w-0 flex-1 truncate font-semibold">{settings?.store_name}</span>
            <SyncPill />
          </header>
        )}
        {due && (
          <div className={`flex items-center gap-2 px-4 py-2 text-sm ${subscription.status === 'past_due' ? 'bg-amber-100 text-amber-900' : 'bg-sky-50 text-sky-900'}`}>
            <AlertTriangle size={16} className="shrink-0" />
            <span className="min-w-0 flex-1">{subscriptionMessage(subscription)}</span>
            {can('owner') ? <Link to="/subscription" className="shrink-0 font-semibold underline">How to pay</Link>
              : <span className="hidden shrink-0 text-xs sm:inline">Tell the owner.</span>}
          </div>
        )}
        <main className={`min-h-0 flex-1 ${isRegister ? '' : 'overflow-y-auto p-4 sm:p-6'}`}>
          <Suspense fallback={<Loading />}>
            <Outlet context={{ openMenu: () => setOpen(true) }} />
          </Suspense>
        </main>
        <BottomNav can={can} onMore={() => setOpen(true)} />
      </div>
      <GuidePanel />
      {password && <PasswordDialog onClose={() => setPassword(false)} />}
    </div>
  );
}
