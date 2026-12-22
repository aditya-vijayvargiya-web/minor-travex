import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import toast from 'react-hot-toast';
import { Eye, Mail, Send, ShieldCheck, UserPlus } from 'lucide-react';
import api from '../lib/api';
import { useAuth } from '../lib/auth';
import { Button, Modal, Notice, Select, Textarea, Input } from './ui';
import { dateRange } from '../lib/format';
import { nameError, optionalPhoneError, safeEmailError, PHONE_MAX_LENGTH } from '../lib/validation';

export default function ShareTripModal({ open, onClose, trip, selectedDepartureId }) {
  const { t } = useTranslation(['dashboard', 'common']);
  const { user } = useAuth();
  return (
    <Modal open={open} onClose={onClose} title={t('dashboard:myTrips.shareModal.title')}>
      {!user ? (
        <div className="space-y-4">
          <p className="text-[15px] text-subtle">{t('dashboard:myTrips.shareModal.loginCopy')}</p>
          <Button to={`/login?next=${encodeURIComponent(`/trips/${trip.slug}`)}`} className="w-full">{t('dashboard:myTrips.shareModal.loginCta')}</Button>
        </div>
      ) : open ? (
        <ShareTripModalBody key={`${trip.slug}-${selectedDepartureId || 'default'}`} onClose={onClose} trip={trip} selectedDepartureId={selectedDepartureId} />
      ) : null}
    </Modal>
  );
}

function ShareTripModalBody({ onClose, trip, selectedDepartureId }) {
  const { t } = useTranslation(['dashboard', 'common']);
  const [contacts, setContacts] = useState([]);
  const [loadingContacts, setLoadingContacts] = useState(true);
  const [contactId, setContactId] = useState('');
  const [departureId, setDepartureId] = useState(selectedDepartureId || trip.departures?.[0]?._id || '');
  const [message, setMessage] = useState('');
  const [includeSms, setIncludeSms] = useState(false);
  const [preview, setPreview] = useState(null);
  const [busy, setBusy] = useState(false);

  // Quick inline trusted-contact creation if user has none yet.
  const [adding, setAdding] = useState(false);
  const [newContact, setNewContact] = useState({ name: '', email: '', phone: '', relationship: 'family' });
  const [contactTouched, setContactTouched] = useState(false);

  const quickErrs = {
    name: nameError(newContact.name),
    email: safeEmailError(newContact.email, { required: true }),
    phone: optionalPhoneError(newContact.phone),
  };
  const quickValid = !quickErrs.name && !quickErrs.email && !quickErrs.phone;

  useEffect(() => {
    let cancelled = false;
    api.get('/trusted-contacts')
      .then((list) => {
        if (cancelled) return;
        setContacts(list);
        if (list.length) setContactId((cur) => cur || list[0]._id);
      })
      .catch(() => { })
      .finally(() => { if (!cancelled) setLoadingContacts(false); });
    return () => { cancelled = true; };
  }, []);

  const addQuickContact = async (e) => {
    e.preventDefault();
    setContactTouched(true);
    if (!quickValid) return;
    setBusy(true);
    try {
      const created = await api.post('/trusted-contacts', {
        ...newContact,
        name: newContact.name.trim(),
        email: newContact.email.trim().toLowerCase(),
        phone: newContact.phone.trim(),
      });
      setContacts((c) => [created, ...c]);
      setContactId(created._id);
      setAdding(false);
      setContactTouched(false);
      setNewContact({ name: '', email: '', phone: '', relationship: 'family' });
      toast.success(t('dashboard:myTrips.shareModal.contactAdded'));
    } catch (err) {
      toast.error(err.message);
    } finally {
      setBusy(false);
    }
  };

  const loadPreview = async () => {
    if (!contactId) return toast.error(t('dashboard:myTrips.shareModal.selectContactToast'));
    setBusy(true);
    try {
      const data = await api.post('/shares/preview', {
        tripSlug: trip.slug,
        departureId: departureId || undefined,
        contactId,
        message,
      });
      setPreview(data);
    } catch (err) {
      toast.error(err.message);
    } finally {
      setBusy(false);
    }
  };

  const confirmShare = async () => {
    setBusy(true);
    try {
      await api.post('/shares', {
        tripSlug: trip.slug,
        departureId: departureId || undefined,
        contactId,
        message,
        includeSms,
      });
      toast.success(t('dashboard:myTrips.shareModal.sentSuccess'));
      onClose();
    } catch (err) {
      toast.error(err.message);
    } finally {
      setBusy(false);
    }
  };

  const selectedContact = contacts.find((c) => c._id === contactId);

  if (loadingContacts) {
    return <p className="py-6 text-sm text-subtle">{t('dashboard:myTrips.shareModal.loadingContacts')}</p>;
  }
  if (adding || contacts.length === 0) {
    return (
      <form onSubmit={addQuickContact} className="space-y-3" noValidate>
        <Notice tone="brand" title={t('dashboard:myTrips.shareModal.addQuickTitle')}>
          {t('dashboard:myTrips.shareModal.addQuickCopy')}
        </Notice>
        <Input label={t('dashboard:myTrips.contactName')} required value={newContact.name} error={(contactTouched || newContact.name) ? quickErrs.name : undefined} onChange={(e) => setNewContact({ ...newContact, name: e.target.value })} />
        <Input label={t('dashboard:myTrips.contactEmail')} type="email" required value={newContact.email} error={(contactTouched || newContact.email) ? quickErrs.email : undefined} onChange={(e) => setNewContact({ ...newContact, email: e.target.value })} />
        <Input label={t('dashboard:myTrips.contactPhone')} type="tel" maxLength={PHONE_MAX_LENGTH} value={newContact.phone} error={newContact.phone ? quickErrs.phone : undefined} onChange={(e) => setNewContact({ ...newContact, phone: e.target.value })} hint={t('common:optional')} />
        <Select label={t('dashboard:myTrips.relationship')} value={newContact.relationship} onChange={(e) => setNewContact({ ...newContact, relationship: e.target.value })}>
          <option value="family">{t('dashboard:myTrips.relationships.family')}</option>
          <option value="friend">{t('dashboard:myTrips.relationships.friend')}</option>
          <option value="partner">{t('dashboard:myTrips.relationships.partner')}</option>
          <option value="colleague">{t('dashboard:myTrips.relationships.colleague')}</option>
          <option value="emergency">{t('dashboard:myTrips.relationships.emergency')}</option>
          <option value="other">{t('dashboard:myTrips.relationships.other')}</option>
        </Select>
        <div className="flex flex-col-reverse gap-2 pt-2 sm:flex-row">
          {contacts.length > 0 && <Button variant="ghost" onClick={() => setAdding(false)}>{t('common:cancel')}</Button>}
          <Button type="submit" loading={busy} disabled={!quickValid} className="flex-1"><UserPlus className="size-4" />{t('dashboard:myTrips.saveContact')}</Button>
        </div>
      </form>
    );
  }
  if (!preview) {
    return (
      <div className="space-y-4">
        <div className="flex flex-col gap-2 sm:flex-row sm:items-end">
          <div className="min-w-0 flex-1">
            <Select label={t('dashboard:myTrips.shareModal.selectContact')} value={contactId} onChange={(e) => setContactId(e.target.value)}>
              {contacts.map((c) => <option key={c._id} value={c._id}>{c.name} ({t(`dashboard:myTrips.relationships.${c.relationship || 'other'}`, { defaultValue: c.relationship })} · {c.email})</option>)}
            </Select>
          </div>
          <Button size="sm" variant="secondary" className="w-full shrink-0 sm:w-auto" onClick={() => setAdding(true)}><UserPlus className="size-4" />{t('common:add')}</Button>
        </div>

        {trip.departures?.length > 0 && (
          <Select label={t('dashboard:myTrips.shareModal.departureDates')} value={departureId} onChange={(e) => setDepartureId(e.target.value)}>
            {trip.departures.map((d) => <option key={d._id} value={d._id}>{dateRange(d.startDate, d.endDate)} · {d.pickupPoint || trip.startLocation || ''}</option>)}
          </Select>
        )}

        <Textarea label={t('dashboard:myTrips.shareModal.personalNote')} rows={2} value={message} onChange={(e) => setMessage(e.target.value)} />

        {selectedContact?.phone && (
          <label className="flex cursor-pointer items-center gap-2.5 text-sm font-semibold">
            <input type="checkbox" checked={includeSms} onChange={(e) => setIncludeSms(e.target.checked)} className="size-4 accent-[#F26A2E]" />
            {t('dashboard:myTrips.shareModal.includeSms')}
          </label>
        )}

        <div className="flex flex-wrap justify-between gap-2 border-t border-line pt-4">
          <Link to="/me/trips?tab=contacts" className="self-center text-xs font-bold text-brand-ink hover:underline" onClick={onClose}>{t('dashboard:myTrips.trustedContactsHeading')}</Link>
          <Button onClick={loadPreview} loading={busy}><Eye className="size-4" />{t('dashboard:myTrips.shareModal.previewBtn')}</Button>
        </div>
      </div>
    );
  }
  return (
    <div className="space-y-4">
      <div className="rounded-2xl border border-line bg-sand/70 p-4 text-[13px]">
        <p className="flex items-center gap-1.5 font-extrabold text-brand-ink"><ShieldCheck className="size-4" />{t('dashboard:myTrips.shareModal.previewTitle', { name: preview.contact.name })}</p>
        <p className="mt-1 font-semibold text-ink">{preview.emailSubject}</p>
        <pre className="mt-2 max-h-56 overflow-y-auto whitespace-pre-wrap rounded-xl bg-white p-3 font-sans text-xs leading-relaxed text-ink/85 ring-1 ring-line">{preview.emailText}</pre>
      </div>
      {!(preview.capabilities.email.configured && preview.capabilities.email.provider === 'brevo') && (
        <Notice tone="warning" title={t('dashboard:myTrips.shareModal.emailUnavailableTitle')}>
          {t('dashboard:myTrips.shareModal.emailUnavailableBody')}
        </Notice>
      )}
      <div className="flex flex-col-reverse gap-2 border-t border-line pt-4 sm:flex-row sm:justify-between">
        <Button variant="ghost" onClick={() => setPreview(null)} disabled={busy}>{t('common:back')}</Button>
        <Button onClick={confirmShare} loading={busy}><Send className="size-4" /><Mail className="size-4" />{t('dashboard:myTrips.shareModal.confirmSend')}</Button>
      </div>
    </div>
  );
}
