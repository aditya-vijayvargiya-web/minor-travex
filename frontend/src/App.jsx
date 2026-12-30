import { Component, Suspense, lazy, useEffect } from 'react';
import { Routes, Route, Outlet, Navigate, useLocation } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import Footer from './components/Footer';
import Navbar from './design/Navbar';
import { DesignProvider } from './design/context';
import { CompareProvider, CompareTray } from './design/Compare';
import useAsync from './lib/useAsync';
import { getPlaces } from './lib/catalog';
import { useSavedTrips } from './lib/saved';
import { RequireRole } from './components/Guards';
import { Button, Spinner } from './components/ui';
import { AssistantProvider } from './lib/assistantContext';
import {
  CLIENT_VERSION_META,
  attachBrowserLifecycleListeners,
  checkInitialBackendHealth,
  resolveApiOrigin,
} from './lib/api';
import ServerWakeupBanner from './components/ServerWakeupBanner';

const FlightCursor = lazy(() => import('./components/FlightCursor'));
const VoiceAssistantWidget = lazy(() => import('./components/assistant/VoiceAssistantWidget'));

const HomePage = lazy(() => import('./traveller/HomePage'));
const PlanYourTripPage = lazy(() => import('./traveller/PlanYourTripPage'));
const ExploreIndiaPage = lazy(() => import('./traveller/ExploreIndiaPage'));
const CityIndexPage = lazy(() => import('./traveller/CityIndexPage'));
const PlacePage = lazy(() => import('./traveller/PlacePage'));
const ComparePage = lazy(() => import('./traveller/ComparePage'));
const DecidePage = lazy(() => import('./traveller/DecidePage'));
const PersonalSuggestionsPage = lazy(() => import('./traveller/PersonalSuggestionsPage'));
const TripDetailPage = lazy(() => import('./pages/TripDetailPage'));
const BookPage = lazy(() => import('./pages/BookPage'));
const BookingPage = lazy(() => import('./pages/BookingPage'));
const MyTripsPage = lazy(() => import('./pages/MyTripsPage'));
const HowItWorksPage = lazy(() => import('./pages/HowItWorksPage'));
const AboutPage = lazy(() => import('./pages/AboutPage'));
const PartnersPage = lazy(() => import('./pages/PartnersPage'));
const OrganiserPage = lazy(() => import('./pages/OrganiserPage'));
const AuthPage = lazy(() => import('./pages/AuthPage'));
const AccountPage = lazy(() => import('./pages/AccountPage'));
const ResetPasswordPage = lazy(() => import('./pages/ResetPasswordPage'));
const NotFoundPage = lazy(() => import('./pages/NotFoundPage'));

const OperatorLayout = lazy(() => import('./pages/operator/OperatorLayout'));
const OperatorOverview = lazy(() => import('./pages/operator/OverviewPage'));
const OperatorProfile = lazy(() => import('./pages/operator/ProfilePage'));
const OperatorPackages = lazy(() => import('./pages/operator/PackagesPage'));
const PackageEditor = lazy(() => import('./pages/operator/PackageEditorPage'));
const PackageStudio = lazy(() => import('./pages/operator/StudioPage'));
const OperatorBookings = lazy(() => import('./pages/operator/BookingsPage'));
const DepartureManifest = lazy(() => import('./pages/operator/DeparturePage'));
const OperatorInsights = lazy(() => import('./pages/operator/InsightsPage'));
const TripGroupPage = lazy(() => import('./pages/TripGroupPage'));

const AdminPage = lazy(() => import('./pages/admin/AdminPage'));

function ScrollToTop() {
  const { pathname } = useLocation();
  useEffect(() => { window.scrollTo(0, 0); }, [pathname]);
  return null;
}

const NO_PLACES = [];

/* Traveller layout: design-system navbar (with sign-in), compare tray, saved trips and the
   place index used by search suggestions. */
function PublicLayout() {
  const { t } = useTranslation('common');
  const places = useAsync(getPlaces, []);
  const saved = useSavedTrips();
  return (
    <DesignProvider base="" places={places.data || NO_PLACES} saved={saved}>
      <CompareProvider>
        <a href="#main" className="sr-only z-[80] rounded-full bg-ink px-4 py-2 font-bold text-white focus:not-sr-only focus:fixed focus:left-4 focus:top-3">{t('skipToContent')}</a>
        <Navbar showAuth />
        <main id="main" tabIndex={-1} className="min-h-dvh outline-none">
          <Suspense fallback={<div className="pt-24"><Spinner /></div>}><Outlet /></Suspense>
        </main>
        <Footer />
        <CompareTray />
        {/* Public traveller pages only; dashboards keep the standard cursor. */}
        <Suspense fallback={null}><FlightCursor /></Suspense>
      </CompareProvider>
    </DesignProvider>
  );
}

function isChunkLoadError(err) {
  const msg = String(err?.message || err || '');
  return err?.name === 'ChunkLoadError'
    || /Failed to fetch dynamically imported module|Importing a module script failed|error loading dynamically imported module/i.test(msg);
}

class RouteChunkErrorBoundary extends Component {
  constructor(props) {
    super(props);
    this.state = { hasError: false, isChunkError: false };
  }

  static getDerivedStateFromError(error) {
    return { hasError: true, isChunkError: isChunkLoadError(error) };
  }

  componentDidCatch(error) {
    if (typeof window !== 'undefined' && isChunkLoadError(error)) {
      const key = `travex:chunk-reload:${CLIENT_VERSION_META.deploymentId}`;
      try {
        if (!window.sessionStorage.getItem(key)) {
          window.sessionStorage.setItem(key, '1');
          window.location.reload();
        }
      } catch {
        // Ignore sessionStorage restrictions
      }
    }
  }

  render() {
    if (this.state.hasError) {
      if (this.state.isChunkError) {
        return (
          <div className="mx-auto max-w-md px-4 py-20 text-center">
            <h1 className="text-xl font-extrabold text-ink">App update available</h1>
            <p className="mt-2 text-sm text-subtle">A newer version of TraveX was deployed. Reload to sync.</p>
            <Button className="mt-6" onClick={() => window.location.reload()}>Reload page</Button>
          </div>
        );
      }
      return (
        <div className="mx-auto max-w-md px-4 py-20 text-center">
          <h1 className="text-xl font-extrabold text-ink">Something went wrong</h1>
          <p className="mt-2 text-sm text-subtle">An unexpected display error occurred on this view.</p>
          <div className="mt-6 flex justify-center gap-2">
            <Button onClick={() => this.setState({ hasError: false, isChunkError: false })}>Try again</Button>
            <Button variant="secondary" onClick={() => { window.location.href = '/'; }}>Home</Button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

export default function App() {
  useEffect(() => {
    checkInitialBackendHealth();
    const detachLifecycle = attachBrowserLifecycleListeners();
    const origin = resolveApiOrigin();
    if (origin && typeof document !== 'undefined' && !document.querySelector(`link[rel="preconnect"][href="${origin}"]`)) {
      const link = document.createElement('link');
      link.rel = 'preconnect';
      link.href = origin;
      link.crossOrigin = 'anonymous';
      document.head.appendChild(link);
    }
    return () => detachLifecycle();
  }, []);

  return (
    <AssistantProvider>
      <ScrollToTop />
      <ServerWakeupBanner />
      <RouteChunkErrorBoundary>
        <Suspense fallback={<div className="pt-32"><Spinner /></div>}>
          <Routes>
          <Route element={<PublicLayout />}>
            <Route path="/" element={<HomePage />} />
            <Route path="/trips" element={<PlanYourTripPage initialMode="packages" />} />
            <Route path="/india" element={<ExploreIndiaPage />} />
            <Route path="/cities" element={<CityIndexPage />} />
            <Route path="/places/:slug" element={<PlacePage />} />
            <Route path="/compare" element={<ComparePage />} />
            <Route path="/plan" element={<PlanYourTripPage initialMode="own" />} />
            <Route path="/decide" element={<DecidePage />} />
            <Route path="/personal-suggestions" element={<PersonalSuggestionsPage />} />
            <Route path="/trips/:slug" element={<TripDetailPage />} />
            <Route path="/trips/:slug/book" element={<RequireRole roles={['traveler']}><BookPage /></RequireRole>} />
            <Route path="/bookings/:id" element={<RequireRole><BookingPage /></RequireRole>} />
            <Route path="/groups/:departureId" element={<RequireRole roles={['traveler']}><TripGroupPage /></RequireRole>} />
            <Route path="/me/trips" element={<RequireRole roles={['traveler']}><MyTripsPage /></RequireRole>} />
            <Route path="/account" element={<RequireRole><AccountPage /></RequireRole>} />
            <Route path="/destinations" element={<Navigate to="/india" replace />} />
            <Route path="/how-it-works" element={<HowItWorksPage />} />
            <Route path="/about" element={<AboutPage />} />
            <Route path="/partners" element={<PartnersPage />} />
            <Route path="/organisers/:slug" element={<OrganiserPage />} />
            <Route path="/login" element={<AuthPage mode="login" />} />
            <Route path="/register" element={<AuthPage mode="register" />} />
            <Route path="/forgot-password" element={<ResetPasswordPage />} />
            <Route path="/reset-password" element={<ResetPasswordPage />} />
            <Route path="*" element={<NotFoundPage />} />
          </Route>
          <Route path="/operator" element={<RequireRole roles={['operator']}><OperatorLayout /></RequireRole>}>
            <Route index element={<OperatorOverview />} />
            <Route path="profile" element={<OperatorProfile />} />
            <Route path="packages" element={<OperatorPackages />} />
            <Route path="packages/new" element={<PackageEditor />} />
            <Route path="packages/:id" element={<PackageEditor />} />
            <Route path="studio" element={<PackageStudio />} />
            <Route path="bookings" element={<OperatorBookings />} />
            <Route path="departures/:id" element={<DepartureManifest />} />
            <Route path="insights" element={<OperatorInsights />} />
            <Route path="groups/:departureId" element={<TripGroupPage organiserView />} />
          </Route>
          <Route path="/admin/*" element={<RequireRole roles={['admin']}><AdminPage /></RequireRole>} />
          </Routes>
        </Suspense>
      </RouteChunkErrorBoundary>
      <Suspense fallback={null}><VoiceAssistantWidget /></Suspense>
    </AssistantProvider>
  );
}

