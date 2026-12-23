import { useEffect, useState } from 'react';
import toast from 'react-hot-toast';
import {
  Building2,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  Download,
  ExternalLink,
  Eye,
  FileText,
  History,
  Mail,
  Phone,
  Search,
  ShieldCheck,
  UserCheck,
  X,
  XCircle,
} from 'lucide-react';
import api, { resolveApiBase } from '../../lib/api';
import useAsync from '../../lib/useAsync';
import { shortDate } from '../../lib/format';
import {
  Badge,
  Button,
  Card,
  EmptyState,
  ErrorState,
  Input,
  Modal,
  Notice,
  PageHeader,
  Spinner,
  Tabs,
  Textarea,
} from '../../components/ui';

const ROLE_LABELS = {
  independent: 'Independent Organizer',
  company: 'Travel Company',
  community: 'Community / Club',
  creator: 'Trip Creator',
  trip_leader: 'Trip Leader',
  agency: 'Travel Agency',
};

const ID_PROOF_LABELS = {
  gov_id: 'Government Photo ID',
  business_reg: 'Business Registration',
  tourism_license: 'Tourism License',
  club_letter: 'Club / College Authorization Letter',
  other: 'Other Proof',
};

function useDebouncedText(value, delay = 250) {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const id = setTimeout(() => setDebounced(value), delay);
    return () => clearTimeout(id);
  }, [value, delay]);
  return debounced;
}

function VerificationStatusBadge({ status }) {
  if (status === 'approved') {
    return (
      <Badge tone="success">
        <CheckCircle2 className="mr-1 size-3.5" aria-hidden />
        Approved
      </Badge>
    );
  }
  if (status === 'rejected') {
    return (
      <Badge tone="danger">
        <XCircle className="mr-1 size-3.5" aria-hidden />
        Rejected
      </Badge>
    );
  }
  return (
    <Badge tone="warning">
      <Clock className="mr-1 size-3.5" aria-hidden />
      Pending Approval
    </Badge>
  );
}

function safeExternalUrl(raw) {
  if (!raw || typeof raw !== 'string') return '';
  try {
    const u = new URL(raw);
    return u.protocol === 'http:' || u.protocol === 'https:' ? u.toString() : '';
  } catch {
    return '';
  }
}

export default function OrganizerVerificationRequestsTab() {
  const [statusFilter, setStatusFilter] = useState('pending');
  const [q, setQ] = useState('');
  const dq = useDebouncedText(q);

  const { data, error, loading, reload } = useAsync(
    () => api.get('/admin/organizer-requests', {
      params: { status: statusFilter || undefined, q: dq || undefined },
    }),
    [statusFilter, dq],
  );

  const [detailId, setDetailId] = useState(null);
  const [approveTarget, setApproveTarget] = useState(null);
  const [approveNote, setApproveNote] = useState('');
  const [rejectTarget, setRejectTarget] = useState(null);
  const [rejectReason, setRejectReason] = useState('');
  const [actionBusy, setActionBusy] = useState(false);

  const [approvedSummary, setApprovedSummary] = useState(null);
  const [docPreview, setDocPreview] = useState(null);
  const [docLoadingKey, setDocLoadingKey] = useState('');

  useEffect(() => () => {
    if (docPreview?.url) URL.revokeObjectURL(docPreview.url);
  }, [docPreview]);

  const detailState = useAsync(
    () => (detailId ? api.get(`/admin/organizer-requests/${detailId}`) : Promise.resolve(null)),
    [detailId],
  );

  const closeDocPreview = () => {
    if (docPreview?.url) URL.revokeObjectURL(docPreview.url);
    setDocPreview(null);
  };

  const openDocument = async (requestId, docIndex, meta, download = false) => {
    const busyKey = `${requestId}:${docIndex}:${download ? 'dl' : 'view'}`;
    setDocLoadingKey(busyKey);
    try {
      const endpoint = `${resolveApiBase()}/admin/organizer-requests/${requestId}/documents/${docIndex}`;
      const res = await fetch(endpoint, { credentials: 'include' });
      if (!res.ok) {
        const msg = res.status === 404
          ? 'Document file was not found in storage.'
          : `Failed to load document (HTTP ${res.status}).`;
        throw new Error(msg);
      }
      const blob = await res.blob();
      const mime = blob.type || meta?.mimeType || 'application/octet-stream';
      const blobUrl = URL.createObjectURL(blob);

      if (download) {
        const a = document.createElement('a');
        a.href = blobUrl;
        a.download = meta?.fileName || `supporting-document-${docIndex + 1}`;
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(blobUrl), 2500);
        return;
      }

      if (docPreview?.url) URL.revokeObjectURL(docPreview.url);
      setDocPreview({
        url: blobUrl,
        mime,
        name: meta?.fileName || meta?.label || `Document ${docIndex + 1}`,
      });
    } catch (err) {
      toast.error(err.message || 'Could not open supporting document.');
    } finally {
      setDocLoadingKey('');
    }
  };

  const confirmApprove = async (e) => {
    e.preventDefault();
    if (!approveTarget) return;
    setActionBusy(true);
    try {
      const res = await api.post(`/admin/organizer-requests/${approveTarget._id}/approve`, {
        note: approveNote.trim() || undefined,
      });
      setApproveTarget(null);
      setApproveNote('');
      setApprovedSummary(res);
      toast.success(
        res?.emailDelivery?.ok
          ? `Approved ${res?.request?.email || approveTarget.email} and emailed activation link.`
          : `Approved ${res?.request?.email || approveTarget.email} (check activation link modal).`,
      );
      reload({ silent: true });
      if (detailId === approveTarget._id) detailState.reload({ silent: true });
    } catch (err) {
      toast.error(err.message || 'Failed to approve request.');
    } finally {
      setActionBusy(false);
    }
  };

  const confirmReject = async (e) => {
    e.preventDefault();
    if (!rejectTarget) return;
    const cleanReason = rejectReason.trim();
    if (cleanReason.length < 3) {
      toast.error('Provide a rejection reason (minimum 3 characters).');
      return;
    }
    setActionBusy(true);
    try {
      await api.post(`/admin/organizer-requests/${rejectTarget._id}/reject`, {
        reason: cleanReason,
      });
      setRejectTarget(null);
      setRejectReason('');
      toast.success(`Rejected request for ${rejectTarget.email} and notified applicant.`);
      reload({ silent: true });
      if (detailId === rejectTarget._id) detailState.reload({ silent: true });
    } catch (err) {
      toast.error(err.message || 'Failed to reject request.');
    } finally {
      setActionBusy(false);
    }
  };

  const copyActivationUrl = async (url) => {
    try {
      await navigator.clipboard.writeText(url);
      toast.success('Activation link copied to clipboard.');
    } catch {
      toast.error('Could not copy automatically.');
    }
  };

  const items = data?.items || [];
  const counts = data?.counts || { pending: 0, approved: 0, rejected: 0, total: 0 };

  return (
    <div className="space-y-6" data-testid="admin-organizer-requests-tab">
      <PageHeader title="Organizer Verification Requests">
        Review identity proofs, organization details, and supporting documents before allowing organizer account creation.
      </PageHeader>

      <div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
        <Tabs
          value={statusFilter}
          onChange={setStatusFilter}
          className="max-w-full"
          tabs={[
            { value: 'pending', label: `Pending Approval (${counts.pending})` },
            { value: 'approved', label: `Approved (${counts.approved})` },
            { value: 'rejected', label: `Rejected (${counts.rejected})` },
            { value: '', label: `All (${counts.total})` },
          ]}
        />
        <Input
          icon={Search}
          placeholder="Search name, email, organization..."
          value={q}
          onChange={(e) => setQ(e.target.value)}
          className="w-full md:w-72"
          data-testid="admin-org-req-search"
        />
      </div>

      {loading && !data ? (
        <Spinner />
      ) : error ? (
        <ErrorState error={error} onRetry={reload} />
      ) : items.length === 0 ? (
        <EmptyState
          icon={UserCheck}
          title={statusFilter === 'pending' ? 'No pending organizer requests' : 'No matching verification requests'}
          body="New organizer verification requests submitted from the registration page appear here."
        />
      ) : (
        <div className="grid gap-4">
          {items.map((r) => {
            const docUrl = safeExternalUrl(r.documentUrl);
            const docs = Array.isArray(r.supportingDocuments) ? r.supportingDocuments : [];
            const roleText = r.organizerRoleLabel || ROLE_LABELS[r.organizerRole] || r.organizerRole;
            const hasAccount = Boolean(r.accountCreatedUser);

            return (
              <Card key={r._id} className="space-y-3 p-4 sm:p-5" data-testid={`org-req-card-${r._id}`}>
                <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-start">
                  <div className="min-w-0 space-y-1.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <h3 className="break-words text-base font-extrabold text-ink">{r.organizationName}</h3>
                      <VerificationStatusBadge status={r.status} />
                      <Badge tone="brand">{roleText}</Badge>
                      {hasAccount && <Badge tone="success">Account Created</Badge>}
                    </div>

                    <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-subtle">
                      <span className="inline-flex items-center gap-1 font-semibold text-ink">
                        <Building2 className="size-3.5 text-brand-ink" aria-hidden />
                        {r.fullName}
                      </span>
                      <span className="inline-flex items-center gap-1 break-all">
                        <Mail className="size-3.5" aria-hidden />
                        {r.email}
                      </span>
                      <span className="inline-flex items-center gap-1">
                        <Phone className="size-3.5" aria-hidden />
                        {r.phone}
                      </span>
                    </div>

                    <p className="text-xs text-subtle">
                      Submitted {shortDate(r.submittedAt || r.createdAt)}
                      {r.reviewedAt && (
                        <>
                          {' '}· Reviewed {shortDate(r.reviewedAt)}
                          {r.reviewedBy?.name ? ` by ${r.reviewedBy.name}` : ''}
                        </>
                      )}
                    </p>
                  </div>

                  <div className="flex shrink-0 flex-wrap gap-2">
                    <Button
                      size="sm"
                      variant="secondary"
                      onClick={() => setDetailId(r._id)}
                      data-testid={`org-req-details-${r._id}`}
                    >
                      <History className="size-4" />
                      Audit & Details
                    </Button>
                    {(r.status === 'pending' || (r.status === 'rejected' && !hasAccount)) && (
                      <Button
                        size="sm"
                        variant="success"
                        onClick={() => {
                          setApproveNote('');
                          setApproveTarget(r);
                        }}
                        data-testid={`org-req-approve-${r._id}`}
                      >
                        <Check className="size-4" />
                        Approve
                      </Button>
                    )}
                    {(r.status === 'pending' || r.status === 'approved') && (
                      <Button
                        size="sm"
                        variant="danger"
                        onClick={() => {
                          setRejectReason('');
                          setRejectTarget(r);
                        }}
                        data-testid={`org-req-reject-${r._id}`}
                      >
                        <X className="size-4" />
                        {hasAccount ? 'Revoke / Reject' : 'Reject'}
                      </Button>
                    )}
                  </div>
                </div>

                {/* Proof, URL, notes & supporting documents row */}
                {(r.idProofType || r.idProofNumber || docUrl || docs.length > 0 || r.notes) && (
                  <div className="space-y-2 rounded-xl border border-line bg-sand/40 p-3 text-xs">
                    {(r.idProofType || r.idProofNumber) && (
                      <p className="text-ink">
                        <span className="font-bold">ID Proof: </span>
                        {ID_PROOF_LABELS[r.idProofType] || r.idProofType || 'Document'}
                        {r.idProofNumber ? ` · Ref: ${r.idProofNumber}` : ''}
                      </p>
                    )}
                    {r.notes && (
                      <p className="break-words text-ink">
                        <span className="font-bold">Applicant notes: </span>
                        {r.notes}
                      </p>
                    )}
                    {docUrl && (
                      <p className="flex flex-wrap items-center gap-1.5 break-all">
                        <span className="font-bold text-ink">Document link:</span>
                        <a
                          href={docUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 font-semibold text-brand-ink underline"
                        >
                          {docUrl}
                          <ExternalLink className="size-3" aria-hidden />
                        </a>
                      </p>
                    )}
                    {docs.length > 0 && (
                      <div className="flex flex-wrap items-center gap-2 pt-0.5">
                        <span className="font-bold text-ink">Uploaded files:</span>
                        {docs.map((docMeta, idx) => (
                          <div
                            key={`${r._id}-doc-${idx}`}
                            className="inline-flex items-center gap-1 rounded-lg border border-line bg-white px-2.5 py-1"
                          >
                            <FileText className="size-3.5 text-brand-ink" aria-hidden />
                            <span className="max-w-[180px] truncate font-semibold text-ink">
                              {docMeta.fileName || docMeta.label || `Document ${idx + 1}`}
                            </span>
                            <button
                              type="button"
                              disabled={docLoadingKey === `${r._id}:${idx}:view`}
                              onClick={() => openDocument(r._id, idx, docMeta, false)}
                              className="ml-1 inline-flex items-center gap-0.5 rounded px-1.5 py-0.5 font-bold text-brand-ink hover:bg-peach/40"
                            >
                              <Eye className="size-3" />
                              View
                            </button>
                            <button
                              type="button"
                              disabled={docLoadingKey === `${r._id}:${idx}:dl`}
                              onClick={() => openDocument(r._id, idx, docMeta, true)}
                              className="inline-flex items-center gap-0.5 rounded px-1.5 py-0.5 font-bold text-subtle hover:bg-sand hover:text-ink"
                              aria-label={`Download ${docMeta.fileName || 'document'}`}
                            >
                              <Download className="size-3" />
                            </button>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                )}

                {r.status === 'rejected' && r.rejectionReason && (
                  <Notice tone="danger">
                    <span className="font-bold">Rejection reason: </span>
                    {r.rejectionReason}
                  </Notice>
                )}
              </Card>
            );
          })}
        </div>
      )}

      {/* Approve confirmation modal */}
      <Modal
        open={Boolean(approveTarget)}
        onClose={() => !actionBusy && setApproveTarget(null)}
        title={`Approve ${approveTarget?.organizationName || 'Organizer'}`}
        footer={(
          <>
            <Button variant="ghost" disabled={actionBusy} onClick={() => setApproveTarget(null)}>
              Cancel
            </Button>
            <Button
              type="submit"
              form="admin-org-approve-form"
              variant="success"
              loading={actionBusy}
              data-testid="confirm-approve-org-btn"
            >
              <ShieldCheck className="size-4" />
              Approve & Send Activation Link
            </Button>
          </>
        )}
      >
        {approveTarget && (
          <form id="admin-org-approve-form" onSubmit={confirmApprove} className="space-y-4">
            <p className="text-sm text-ink">
              Approving <strong>{approveTarget.fullName}</strong> ({approveTarget.email}) will generate a single-use expiring activation link and email it to them so they can complete their organizer account creation.
            </p>
            <Textarea
              label="Optional internal / approval note"
              rows={3}
              value={approveNote}
              onChange={(e) => setApproveNote(e.target.value)}
              placeholder="e.g. Verified club registration certificate and phone contact."
              data-testid="approve-org-note-input"
            />
          </form>
        )}
      </Modal>

      {/* Reject confirmation modal */}
      <Modal
        open={Boolean(rejectTarget)}
        onClose={() => !actionBusy && setRejectTarget(null)}
        title={`Reject ${rejectTarget?.organizationName || 'Organizer'}`}
        footer={(
          <>
            <Button variant="ghost" disabled={actionBusy} onClick={() => setRejectTarget(null)}>
              Cancel
            </Button>
            <Button
              type="submit"
              form="admin-org-reject-form"
              variant="danger"
              loading={actionBusy}
              data-testid="confirm-reject-org-btn"
            >
              <XCircle className="size-4" />
              Reject Request
            </Button>
          </>
        )}
      >
        {rejectTarget && (
          <form id="admin-org-reject-form" onSubmit={confirmReject} className="space-y-4">
            <p className="text-sm text-ink">
              Provide a clear reason for rejecting <strong>{rejectTarget.email}</strong>. This reason will be emailed to the applicant and logged in the audit trail.
            </p>
            {rejectTarget.accountCreatedUser && (
              <Notice tone="warning">
                An organizer account already exists for this request. Rejecting will immediately block organizer dashboard/API login and invalidate active sessions.
              </Notice>
            )}
            <Textarea
              label="Rejection reason (required)"
              required
              rows={3}
              value={rejectReason}
              onChange={(e) => setRejectReason(e.target.value)}
              placeholder="e.g. Supporting ID proof is blurry or organization registration number could not be verified."
              data-testid="reject-org-reason-input"
            />
          </form>
        )}
      </Modal>

      {/* Post-approval activation link modal */}
      <Modal
        open={Boolean(approvedSummary)}
        onClose={() => setApprovedSummary(null)}
        title="Organizer Approved"
        footer={<Button onClick={() => setApprovedSummary(null)}>Done</Button>}
      >
        {approvedSummary && (
          <div className="space-y-4 text-sm">
            <Notice tone={approvedSummary.emailDelivery?.ok ? 'success' : 'warning'}>
              {approvedSummary.emailDelivery?.ok
                ? `Approval email with the expiring activation link was sent to ${approvedSummary.request?.email}.`
                : `Request was approved, but automated email delivery failed: ${approvedSummary.emailDelivery?.error || 'unknown error'}. Share the secure activation link below directly if needed.`}
            </Notice>
            <div className="space-y-1.5 rounded-xl border border-line bg-sand/50 p-3">
              <p className="text-xs font-bold text-subtle">
                Expiring Activation URL (expires {shortDate(approvedSummary.tokenExpiresAt)}):
              </p>
              <p className="break-all font-mono text-xs text-ink">{approvedSummary.activationUrl}</p>
              <Button
                type="button"
                size="sm"
                variant="secondary"
                onClick={() => copyActivationUrl(approvedSummary.activationUrl)}
              >
                <Copy className="size-3.5" />
                Copy Activation Link
              </Button>
            </div>
          </div>
        )}
      </Modal>

      {/* Audit & detail modal */}
      <Modal
        open={Boolean(detailId)}
        onClose={() => setDetailId(null)}
        title="Verification Request & Audit Trail"
        className="max-w-2xl"
      >
        {detailState.loading && !detailState.data ? (
          <Spinner />
        ) : detailState.error ? (
          <ErrorState error={detailState.error} onRetry={detailState.reload} />
        ) : detailState.data && (
          <div className="space-y-4 text-sm">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-lg font-extrabold text-ink">{detailState.data.organizationName}</h3>
                <p className="text-xs text-subtle">
                  {detailState.data.fullName} · {detailState.data.email} · {detailState.data.phone}
                </p>
              </div>
              <VerificationStatusBadge status={detailState.data.status} />
            </div>

            {detailState.data.rejectionReason && (
              <Notice tone="danger">
                <strong>Rejection Reason:</strong> {detailState.data.rejectionReason}
              </Notice>
            )}

            {detailState.data.adminNotes && (
              <div className="rounded-xl bg-sand p-3 text-xs">
                <strong>Admin Note:</strong> {detailState.data.adminNotes}
              </div>
            )}

            <div>
              <h4 className="mb-2 text-xs font-extrabold uppercase tracking-wider text-subtle">Audit History</h4>
              <ul className="space-y-2 rounded-xl border border-line bg-white p-3">
                {(detailState.data.auditHistory || []).map((entry, idx) => (
                  <li key={`${entry.action}-${idx}`} className="flex flex-col gap-0.5 border-b border-line/60 pb-2 text-xs last:border-b-0 last:pb-0">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-bold text-ink">{entry.action}</span>
                      <span className="text-subtle">{shortDate(entry.at)}</span>
                    </div>
                    {entry.actorEmail && <span className="text-subtle">Actor: {entry.actorEmail}</span>}
                    {entry.note && <span className="text-ink">{entry.note}</span>}
                  </li>
                ))}
              </ul>
            </div>
          </div>
        )}
      </Modal>

      {/* Supporting Document Preview Modal */}
      <Modal
        open={Boolean(docPreview)}
        onClose={closeDocPreview}
        title={docPreview?.name || 'Supporting Document'}
        className="max-w-3xl"
      >
        {docPreview && (
          <div className="space-y-3">
            {docPreview.mime.startsWith('image/') ? (
              <img
                src={docPreview.url}
                alt={docPreview.name}
                className="max-h-[70vh] w-full rounded-xl border border-line object-contain bg-sand/30"
              />
            ) : docPreview.mime === 'application/pdf' ? (
              <iframe
                src={docPreview.url}
                title={docPreview.name}
                className="h-[70vh] w-full rounded-xl border border-line bg-white"
              />
            ) : (
              <Notice tone="info">Preview unavailable for {docPreview.mime}. Use download below.</Notice>
            )}
            <div className="flex justify-end">
              <a
                href={docPreview.url}
                download={docPreview.name}
                className="inline-flex items-center gap-1.5 rounded-full bg-brand px-4 py-2 text-xs font-bold text-white"
              >
                <Download className="size-3.5" />
                Download Document
              </a>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
}
