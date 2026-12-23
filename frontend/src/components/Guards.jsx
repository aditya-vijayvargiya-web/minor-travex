import { Link, Navigate, useLocation } from 'react-router-dom';
import { useAuth } from '../lib/auth';
import { Button, Card, Notice, Spinner } from './ui';

export function RequireRole({ roles, children }) {
  const { user, loading, logout } = useAuth();
  const location = useLocation();
  if (loading) return <div className="pt-32"><Spinner /></div>;
  if (!user) return <Navigate to={`/login?next=${encodeURIComponent(location.pathname + location.search)}`} replace />;
  if (roles && !roles.includes(user.role)) return <Navigate to="/" replace />;
  if (
    roles?.includes('operator')
    && user.role === 'operator'
    && ['pending', 'rejected'].includes(user.organizerApprovalStatus)
  ) {
    const isRejected = user.organizerApprovalStatus === 'rejected';
    return (
      <div className="mx-auto max-w-lg px-4 py-20">
        <Card className="space-y-4 p-6">
          <h1 className="font-display text-xl font-extrabold text-ink">
            {isRejected ? 'Organizer Verification Rejected' : 'Organizer Account Pending Approval'}
          </h1>
          <Notice tone={isRejected ? 'danger' : 'warning'}>
            {isRejected
              ? (user.organizerRejectionReason || 'Your organizer verification request was rejected by an administrator.')
              : 'Your organizer account cannot access the organizer dashboard until an administrator approves your verification request.'}
          </Notice>
          <div className="flex flex-wrap gap-2">
            <Link to={`/register?role=operator&email=${encodeURIComponent(user.email || '')}`}>
              <Button size="sm" variant="secondary">Check Verification Status</Button>
            </Link>
            <Button size="sm" variant="ghost" onClick={logout}>Sign out</Button>
          </div>
        </Card>
      </div>
    );
  }
  return children;
}
