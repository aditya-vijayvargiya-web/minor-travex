import { Outlet, Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { LayoutDashboard, Package, Sparkles, Ticket, Building2, BarChart3 } from 'lucide-react';
import DashboardShell from '../../components/DashboardShell';
import { Spinner, ErrorState, Notice } from '../../components/ui';
import useAsync from '../../lib/useAsync';
import api from '../../lib/api';
import Onboarding from './Onboarding';

export default function OperatorLayout() {
  const { t } = useTranslation(['dashboard', 'common']);
  const nav = [
    { to: '/operator', label: t('dashboard:operator.overview'), icon: LayoutDashboard, end: true },
    { to: '/operator/packages', label: t('dashboard:operator.packages'), icon: Package },
    { to: '/operator/studio', label: t('dashboard:operator.studio'), icon: Sparkles },
    { to: '/operator/bookings', label: t('dashboard:operator.bookings'), icon: Ticket },
    { to: '/operator/insights', label: t('dashboard:operator.insights'), icon: BarChart3 },
    { to: '/operator/profile', label: t('dashboard:operator.profile'), icon: Building2 },
  ];
  const { data, error, loading, reload } = useAsync(() => api.get('/operator/profile'), []);
  const operator = data?.operator || null;
  const verification = data?.verification || null;
  const reloadOperator = () => reload({ silent: true });

  let banner = null;
  if (operator?.status === 'pending') {
    banner = (
      <div className="px-4 pt-4 sm:px-6 lg:px-10">
        <Notice tone="warning" title={t('dashboard:operatorExtra.layout.reviewTitle')} className="mx-auto max-w-6xl">
          {t('dashboard:operatorExtra.layout.reviewBody')}
        </Notice>
      </div>
    );
  } else if (operator?.status === 'rejected') {
    banner = (
      <div className="px-4 pt-4 sm:px-6 lg:px-10">
        <Notice tone="danger" title={t('dashboard:operatorExtra.layout.rejectedTitle')} className="mx-auto max-w-6xl">
          {operator.statusNote ? <p>{t('dashboard:operatorExtra.layout.reasonPrefix', { note: operator.statusNote })}</p> : null}
          <p className="mt-1">{t('dashboard:operatorExtra.layout.updateProfilePrefix')} <Link to="/operator/profile" className="font-bold underline">{t('dashboard:operatorExtra.layout.businessProfileLink')}</Link> {t('dashboard:operatorExtra.layout.updateProfileSuffix')}</p>
        </Notice>
      </div>
    );
  }

  let content;
  if (loading && !data) content = <Spinner label={t('common:loading')} />;
  else if (error) content = <ErrorState error={error} onRetry={reload} />;
  else if (!operator) content = <Onboarding onCreated={reloadOperator} />;
  else content = <Outlet context={{ operator, verification, reloadOperator }} />;

  return <DashboardShell nav={nav} title={t('dashboard:operator.dashboard')} banner={banner}>{content}</DashboardShell>;
}
