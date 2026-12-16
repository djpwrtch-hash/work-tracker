import { lazy, Suspense, type ComponentType, type ReactNode } from 'react';
import { Routes, Route } from 'react-router-dom';
import DashboardLoading from './pages/DashboardLoading';
import AnalyticsLoading from './pages/AnalyticsLoading';
import RequireRole from './components/RequireRole';

const Index = lazyWithRetry(() => import('./pages/Index'));
const Login = lazyWithRetry(() => import('./pages/Login'));
const ForgotPassword = lazyWithRetry(() => import('./pages/ForgotPassword'));
const ResetPassword = lazyWithRetry(() => import('./pages/ResetPassword'));
const PrivacyPolicy = lazyWithRetry(() => import('./pages/PrivacyPolicy'));
const Dashboard = lazyWithRetry(() => import('./pages/Dashboard'));
const Attendance = lazyWithRetry(() => import('./pages/Attendance'));
const Leaves = lazyWithRetry(() => import('./pages/Leaves'));
const Tasks = lazyWithRetry(() => import('./pages/Tasks'));
const Plans = lazyWithRetry(() => import('./pages/Plans'));
const Reports = lazyWithRetry(() => import('./pages/Reports'));
const Appraisals = lazyWithRetry(() => import('./pages/Appraisals'));
const Documents = lazyWithRetry(() => import('./pages/Documents'));
const Files = lazyWithRetry(() => import('./pages/Files'));
const EmployeeDatabase = lazyWithRetry(() => import('./pages/EmployeeDatabase'));
const Team = lazyWithRetry(() => import('./pages/Team'));
const Holidays = lazyWithRetry(() => import('./pages/Holidays'));
const Instruments = lazyWithRetry(() => import('./pages/Instruments'));
const Departments = lazyWithRetry(() => import('./pages/Departments'));
const Roles = lazyWithRetry(() => import('./pages/Roles'));
const Users = lazyWithRetry(() => import('./pages/Users'));
const Analytics = lazyWithRetry(() => import('./pages/Analytics'));
const Logs = lazyWithRetry(() => import('./pages/Logs'));
const Security = lazyWithRetry(() => import('./pages/Security'));
const Profile = lazyWithRetry(() => import('./pages/Profile'));
const Notifications = lazyWithRetry(() => import('./pages/Notifications'));
const Chat = lazyWithRetry(() => import('./pages/Chat'));
const NotFound = lazyWithRetry(() => import('./pages/NotFound'));

function withSuspense(element: ReactNode, fallback: ReactNode = null) {
  return <Suspense fallback={fallback}>{element}</Suspense>;
}

const CHUNK_RELOAD_KEY = 'wt-chunk-reload-at';

/**
 * After a deploy the previous build's chunk filenames disappear. An already-open
 * tab that lazily imports one gets "Failed to fetch dynamically imported
 * module". Reload once to pick up the new index.html (served no-store) and its
 * new asset names; the timestamp guard prevents a reload loop.
 */
function lazyWithRetry<T extends ComponentType<any>>(factory: () => Promise<{ default: T }>) {
  return lazy(() =>
    factory().catch((err) => {
      try {
        const last = Number(sessionStorage.getItem(CHUNK_RELOAD_KEY) ?? 0);
        if (Date.now() - last > 10_000) {
          sessionStorage.setItem(CHUNK_RELOAD_KEY, String(Date.now()));
          window.location.reload();
        }
      } catch {
        // sessionStorage unavailable — fall through and surface the error.
      }
      throw err;
    }),
  );
}

export default function AppRoutes() {
  return (
    <Routes>
      <Route path="/" element={withSuspense(<Index />)} />
      <Route path="/login" element={withSuspense(<Login />)} />
      <Route path="/forgot-password" element={withSuspense(<ForgotPassword />)} />
      <Route path="/reset-password" element={withSuspense(<ResetPassword />)} />
      <Route path="/privacy-policy" element={withSuspense(<PrivacyPolicy />)} />
      <Route path="/dashboard" element={withSuspense(<Dashboard />, <DashboardLoading />)} />
      <Route path="/attendance" element={withSuspense(<Attendance />)} />
      <Route path="/leaves" element={withSuspense(<Leaves />)} />
      <Route path="/tasks" element={withSuspense(<Tasks />)} />
      <Route path="/plans" element={withSuspense(<Plans />)} />
      <Route path="/reports" element={withSuspense(<Reports />)} />
      <Route path="/appraisals" element={<RequireRole roles={['director', 'hr']}>{withSuspense(<Appraisals />)}</RequireRole>} />
      <Route path="/documents" element={withSuspense(<Documents />)} />
      <Route path="/files" element={withSuspense(<Files />)} />
      <Route path="/employee-database" element={<RequireRole roles={['director', 'hr']}>{withSuspense(<EmployeeDatabase />)}</RequireRole>} />
      <Route path="/team" element={withSuspense(<Team />)} />
      <Route path="/holidays" element={withSuspense(<Holidays />)} />
      <Route path="/instruments" element={withSuspense(<Instruments />)} />
      <Route path="/departments" element={withSuspense(<Departments />)} />
      <Route path="/roles" element={<RequireRole roles={['director', 'hr']}>{withSuspense(<Roles />)}</RequireRole>} />
      <Route path="/users" element={<RequireRole roles={['director']}>{withSuspense(<Users />)}</RequireRole>} />
      <Route path="/analytics" element={<RequireRole roles={['director', 'hr']}>{withSuspense(<Analytics />, <AnalyticsLoading />)}</RequireRole>} />
      <Route path="/logs" element={<RequireRole roles={['director', 'hr']}>{withSuspense(<Logs />)}</RequireRole>} />
      <Route path="/security" element={<RequireRole roles={['director']}>{withSuspense(<Security />)}</RequireRole>} />
      <Route path="/profile" element={withSuspense(<Profile />)} />
      <Route path="/chat" element={withSuspense(<Chat />)} />
      <Route path="/notifications" element={withSuspense(<Notifications />)} />
      <Route path="*" element={withSuspense(<NotFound />)} />
    </Routes>
  );
}
