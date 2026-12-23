/* Trip group: a private chat for one departure's organiser and confirmed travellers.
   Mobile-first; polls for new messages every few seconds while the tab is visible (no
   real-time transport in V0.1). Access is decided by the server on every request. */
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import toast from 'react-hot-toast';
import { ArrowLeft, Bell, BellOff, Flag, Info, Lock, LogOut, Megaphone, Pin, SendHorizontal, Users } from 'lucide-react';
import api from '../lib/api';
import { useAuth } from '../lib/auth';
import usePageTitle from '../lib/usePageTitle';
import { dateRange, weekdayDate } from '../lib/format';
import { getRealtimeSocket, isRealtimeUnavailable } from '../lib/socket';
import { Button, Spinner, cx } from '../components/ui';
import MessageBubble from '../components/MessageBubble';
import { Dialog, Drawer } from '../design/Dialog';
import { PreferenceSelector } from '../design/Inputs';

const MAX = 1000;
const dayLabel = (d) => weekdayDate(d);

function Locked({ error, back }) {
  const { t } = useTranslation(['dashboard', 'common']);
  return (
    <div className="mx-auto max-w-md px-4 py-20 text-center">
      <span className="mx-auto grid size-14 place-items-center rounded-2xl bg-sand text-subtle"><Lock className="size-7" aria-hidden /></span>
      <h1 className="mt-4 text-xl font-extrabold">{error.status === 404 ? t('dashboard:groupsExtra.notFoundTitle') : t('dashboard:groupsExtra.privateTitle')}</h1>
      <p className="mt-2 text-[15px] text-subtle">{error.message}</p>
      <Button className="mt-6" variant="secondary" to={back}>{t('dashboard:groupsExtra.goBack')}</Button>
    </div>
  );
}

export default function TripGroupPage({ organiserView = false }) {
  const { t } = useTranslation(['dashboard', 'common']);
  const { departureId } = useParams();
  const { user } = useAuth();
  const navigate = useNavigate();
  const back = organiserView ? `/operator/departures/${departureId}` : '/me/trips';
  const [info, setInfo] = useState(null);
  const [error, setError] = useState(null);
  const [messages, setMessages] = useState([]);
  const [lastRead, setLastRead] = useState(null);
  const [hasMore, setHasMore] = useState(false);
  const [text, setText] = useState('');
  const [asAnnouncement, setAsAnnouncement] = useState(false);
  const [sending, setSending] = useState(false);
  const [drawer, setDrawer] = useState(false);
  const [reporting, setReporting] = useState(null);
  const [leaving, setLeaving] = useState(false);
  const [liveStatus, setLiveStatus] = useState(() => (isRealtimeUnavailable() ? 'polling' : 'connecting')); // connecting | polling | live | offline
  const [typingUsers, setTypingUsers] = useState([]);
  const listRef = useRef(null);
  const stick = useRef(true);
  const latest = useRef(null);
  const typingTimerRef = useRef(null);
  const typingEmitRef = useRef(0);
  usePageTitle(info ? `${info.trip.title} · ${t('dashboard:groups.pageTitle')}` : t('dashboard:groups.pageTitle'));

  // Tell the navbar badge to refresh once messages are marked read.
  const markRead = useCallback(() => { api.post(`/groups/${departureId}/read`).then(() => window.dispatchEvent(new Event('travex:groups-read'))).catch(() => { }); }, [departureId]);

  const mergeIncoming = useCallback((incoming) => {
    const list = Array.isArray(incoming) ? incoming : [incoming];
    if (!list.length) return;
    const newest = list.at(-1)?.createdAt;
    if (newest && (!latest.current || new Date(newest) > new Date(latest.current))) {
      latest.current = newest;
    }
    setMessages((cur) => {
      const next = [...cur];
      for (const m of list) {
        if (!m?._id) continue;
        const idx = next.findIndex((x) => x._id === m._id || (m.clientMessageId && x.clientMessageId === m.clientMessageId));
        if (idx >= 0) next[idx] = { ...next[idx], ...m, pending: false };
        else next.push(m);
      }
      return next;
    });
  }, []);

  // Initial load.
  useEffect(() => {
    let live = true;
    (async () => {
      try {
        const [i, m] = await Promise.all([api.get(`/groups/${departureId}`), api.get(`/groups/${departureId}/messages`)]);
        if (!live) return;
        setInfo(i); setMessages(m.items); setHasMore(m.hasMore); setLastRead(m.lastReadAt);
        latest.current = m.items.at(-1)?.createdAt || m.serverTime;
        markRead();
      } catch (e) { if (live) setError(e); }
    })();
    return () => { live = false; };
  }, [departureId, markRead]);

  // Real-time Socket.IO room lifecycle, offline catch-up sync, HTTP polling fallback, typing, moderation, and revocation.
  const infoLoaded = Boolean(info);
  useEffect(() => {
    if (!infoLoaded) return undefined;
    let active = true;
    const pollCatchUp = async () => {
      if (!active || document.visibilityState !== 'visible') return;
      try {
        const m = await api.get(`/groups/${departureId}/messages`, {
          params: latest.current ? { after: latest.current } : undefined,
        });
        if (!active || !m?.items?.length) return;
        mergeIncoming(m.items);
        if (m.items.some((x) => !x.mine)) markRead();
      } catch { /* ignore transient poll errors */ }
    };

    const socket = getRealtimeSocket();
    const pollTimer = setInterval(() => {
      if (!socket?.connected) pollCatchUp();
    }, 5000);
    if (!socket) {
      return () => { active = false; clearInterval(pollTimer); };
    }

    const joinRoom = () => {
      socket.emit('group:join', { departureId, since: latest.current }, (ack) => {
        if (ack?.ok) {
          setLiveStatus('live');
          if (ack.missed?.length) {
            mergeIncoming(ack.missed);
            markRead();
          }
        } else if (ack?.status === 403 || ack?.status === 404) {
          setError({ status: ack.status, message: ack.message || 'Access revoked' });
        }
      });
    };

    const onConnect = () => joinRoom();
    const onDisconnect = () => setLiveStatus('offline');
    const onConnectError = () => setLiveStatus('offline');

    const onMessage = (msg) => {
      if (String(msg?.departureId) !== String(departureId)) return;
      mergeIncoming(msg);
      if (!msg.mine) markRead();
    };

    const onModerated = (ev) => {
      if (String(ev?.departureId) !== String(departureId)) return;
      setMessages((cur) => cur.map((m) => (String(m._id) === String(ev.messageId) ? { ...m, hidden: ev.hidden, body: ev.hidden ? (ev.body || 'This message was removed by moderators.') : m.body } : m)));
    };

    const onAnnouncement = (ev) => {
      if (String(ev?.departureId) !== String(departureId) || !ev?.announcement) return;
      if (ev.announcement.pinned) {
        setInfo((prev) => (prev ? { ...prev, pinned: [ev.announcement, ...(prev.pinned || []).filter((p) => p._id !== ev.announcement._id)].slice(0, 5) } : prev));
      }
    };

    const onTyping = (ev) => {
      if (String(ev?.departureId) !== String(departureId) || !ev?.name) return;
      setTypingUsers((prev) => (ev.typing ? [...new Set([...prev, ev.name])].slice(0, 4) : prev.filter((n) => n !== ev.name)));
      clearTimeout(typingTimerRef.current);
      if (ev.typing) {
        typingTimerRef.current = setTimeout(() => setTypingUsers([]), 3500);
      }
    };

    const onRevoked = (ev) => {
      if (String(ev?.departureId) !== String(departureId)) return;
      setError({ status: 403, message: ev.reason || 'This trip group is no longer accessible.' });
    };

    socket.on('connect', onConnect);
    socket.on('disconnect', onDisconnect);
    socket.on('connect_error', onConnectError);
    socket.on('group:message', onMessage);
    socket.on('group:message_moderated', onModerated);
    socket.on('group:announcement', onAnnouncement);
    socket.on('group:typing', onTyping);
    socket.on('group:revoked', onRevoked);

    if (socket.connected) joinRoom();

    return () => {
      active = false;
      clearInterval(pollTimer);
      clearTimeout(typingTimerRef.current);
      socket.emit('group:leave', { departureId });
      socket.off('connect', onConnect);
      socket.off('disconnect', onDisconnect);
      socket.off('connect_error', onConnectError);
      socket.off('group:message', onMessage);
      socket.off('group:message_moderated', onModerated);
      socket.off('group:announcement', onAnnouncement);
      socket.off('group:typing', onTyping);
      socket.off('group:revoked', onRevoked);
    };
  }, [infoLoaded, departureId, markRead, mergeIncoming]);

  // Keep the view at the bottom when new messages arrive, unless the user scrolled up.
  useLayoutEffect(() => {
    const el = listRef.current;
    if (el && stick.current) el.scrollTop = el.scrollHeight;
  }, [messages]);
  const onScroll = () => { const el = listRef.current; if (el) stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80; };

  const loadOlder = async () => {
    const first = messages[0];
    if (!first) return;
    const el = listRef.current;
    const prevHeight = el ? el.scrollHeight : 0;
    try {
      const m = await api.get(`/groups/${departureId}/messages`, { params: { before: first.createdAt } });
      stick.current = false;
      setMessages((cur) => {
        const seen = new Set(cur.map((x) => x._id));
        return [...m.items.filter((x) => !seen.has(x._id)), ...cur];
      });
      setHasMore(m.hasMore);
      requestAnimationFrame(() => {
        const curEl = listRef.current;
        if (curEl) curEl.scrollTop = curEl.scrollHeight - prevHeight;
      });
    } catch (e) {
      toast.error(e.message || t('common:states.errorTitle'));
    }
  };

  const notifyTyping = (typing) => {
    const socket = getRealtimeSocket();
    if (!socket?.connected) return;
    const now = Date.now();
    if (typing && now - typingEmitRef.current < 1500) return;
    typingEmitRef.current = typing ? now : 0;
    socket.emit('group:typing', { departureId, typing });
  };

  const send = async (e) => {
    e?.preventDefault();
    const body = text.trim();
    if (!body || sending) return;
    const clientMessageId = (typeof crypto !== 'undefined' && crypto.randomUUID) ? crypto.randomUUID() : `cid-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    const temp = { _id: `tmp-${clientMessageId}`, clientMessageId, body, kind: asAnnouncement ? 'announcement' : 'message', mine: true, pending: true, createdAt: new Date().toISOString(), author: { name: 'You', role: info.me.role } };
    stick.current = true;
    setMessages((cur) => [...cur, temp]);
    setText('');
    setSending(true);
    notifyTyping(false);

    const failRestore = (err) => {
      setMessages((cur) => cur.filter((x) => x._id !== temp._id));
      setText(body);
      toast.error(err?.message || t('dashboard:groupsExtra.sendFailed'), { duration: 6000 });
      if (err?.status === 403) setError(err);
    };

    try {
      const socket = getRealtimeSocket();
      let msg = null;
      if (socket?.connected) {
        msg = await new Promise((resolve, reject) => {
          const timer = setTimeout(() => reject(new Error('timeout')), 4000);
          socket.emit('group:send', { departureId, body, kind: asAnnouncement ? 'announcement' : undefined, clientMessageId }, (ack) => {
            clearTimeout(timer);
            if (ack?.ok) resolve(ack.message);
            else reject(Object.assign(new Error(ack?.message || 'Failed to send'), { status: ack?.status || 400 }));
          });
        }).catch(async (sockErr) => {
          if (sockErr?.message === 'timeout') {
            return api.post(`/groups/${departureId}/messages`, { body, kind: asAnnouncement ? 'announcement' : undefined, clientMessageId });
          }
          throw sockErr;
        });
      } else {
        msg = await api.post(`/groups/${departureId}/messages`, { body, kind: asAnnouncement ? 'announcement' : undefined, clientMessageId });
      }
      mergeIncoming({ ...msg, clientMessageId });
      setAsAnnouncement(false);
    } catch (err) {
      failRestore(err);
    } finally { setSending(false); }
  };

  const toggleMute = async () => {
    const muted = !info.me.muted;
    try {
      await api.post(`/groups/${departureId}/mute`, { muted });
      setInfo((i) => ({ ...i, me: { ...i.me, muted } }));
      toast.success(muted ? t('dashboard:groupsExtra.mutedToast') : t('dashboard:groupsExtra.unmutedToast'));
    } catch (e) {
      toast.error(e.message || t('common:states.errorTitle'));
    }
  };
  const leave = async () => {
    try { await api.post(`/groups/${departureId}/leave`); toast.success(t('dashboard:groupsExtra.leftToast')); navigate(back); } catch (e) { toast.error(e.message); }
  };

  if (error) return <Locked error={error} back={back} />;
  if (!info) return <Spinner className="py-32" label={t('dashboard:groupsExtra.openingGroup')} />;

  // Day separators and a "new messages" marker at the first unread message from someone else.
  let lastDay = null;
  let lastAuthor = null;
  let markerShown = false;
  const rows = [];
  for (const m of messages) {
    const d = dayLabel(m.createdAt);
    if (d !== lastDay) { rows.push(<li key={`d-${m._id}`} className="my-4 text-center"><span className="rounded-full bg-sand px-3 py-1 text-xs font-bold text-subtle">{d}</span></li>); lastDay = d; lastAuthor = null; }
    if (!markerShown && lastRead && !m.mine && !m.pending && new Date(m.createdAt) > new Date(lastRead)) {
      rows.push(<li key={`n-${m._id}`} className="my-3 flex items-center gap-2 text-xs font-extrabold text-brand-ink" aria-label={t('dashboard:groupsExtra.newMessagesAria')}><span className="h-px flex-1 bg-brand/40" />{t('dashboard:groupsExtra.newBadge')}<span className="h-px flex-1 bg-brand/40" /></li>);
      markerShown = true;
    }
    const authorKey = `${m.mine}-${m.author.name}`;
    rows.push(<MessageBubble key={m._id} m={m} showAuthor={authorKey !== lastAuthor} onReport={setReporting} />);
    lastAuthor = m.kind === 'announcement' ? null : authorKey;
  }

  const displayStatus = liveStatus === 'live' ? 'live' : isRealtimeUnavailable() ? 'polling' : liveStatus;
  return (
    <div className={cx('mx-auto flex max-w-3xl flex-col', organiserView ? '-mx-4 -my-6 h-[calc(100dvh-7rem)] sm:-mx-6 lg:-mx-10 lg:-my-10 lg:h-dvh xl:-mx-12' : 'h-[calc(100dvh-4rem)]')}>
      <header className="flex items-center gap-1.5 border-b border-line bg-ivory px-3 py-2.5 sm:gap-2 sm:px-4">
        <Link to={back} className="grid size-11 shrink-0 place-items-center rounded-full hover:bg-sand sm:size-10" aria-label={t('dashboard:groupsExtra.backAria')}><ArrowLeft className="size-5" /></Link>
        <button type="button" onClick={() => setDrawer(true)} className="min-w-0 flex-1 rounded-xl px-1 text-left hover:bg-sand/60">
          <div className="flex items-center gap-2">
            <h1 className="min-w-0 truncate text-[16px] font-extrabold leading-tight">{info.trip.title}</h1>
            <span
              title={displayStatus === 'live' ? t('dashboard:groups.liveConnected') : displayStatus === 'polling' ? t('dashboard:groups.liveSync', { defaultValue: 'Live sync' }) : t('dashboard:groups.reconnecting')}
              className={cx('inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-full px-2 py-0.5 text-[10px] font-extrabold uppercase tracking-wider', displayStatus === 'live' || displayStatus === 'polling' ? 'bg-success-bg text-success' : 'bg-sand text-subtle')}
            >
              <span className={cx('size-1.5 rounded-full', displayStatus === 'live' || displayStatus === 'polling' ? 'bg-success' : 'bg-warning')} aria-hidden />
              <span className="hidden sm:inline">{displayStatus === 'live' ? t('dashboard:groups.liveConnected') : displayStatus === 'polling' ? t('dashboard:groups.liveSync', { defaultValue: 'Live sync' }) : t('dashboard:groups.reconnecting')}</span>
            </span>
          </div>
          <p className="truncate text-xs font-semibold text-subtle">{dateRange(info.departure.startDate, info.departure.endDate)} · {t('dashboard:groups.membersCount', { count: info.members.length })}{info.me.muted ? ` · ${t('dashboard:groups.mute')}` : ''}</p>
        </button>
        <button type="button" onClick={toggleMute} className="grid size-11 shrink-0 place-items-center rounded-full hover:bg-sand sm:size-10" aria-label={info.me.muted ? t('dashboard:groups.unmute') : t('dashboard:groups.mute')} aria-pressed={info.me.muted}>
          {info.me.muted ? <BellOff className="size-5 text-subtle" /> : <Bell className="size-5" />}
        </button>
        <button type="button" onClick={() => setDrawer(true)} className="grid size-11 shrink-0 place-items-center rounded-full hover:bg-sand sm:size-10" aria-label={t('dashboard:groups.pageTitle')}><Info className="size-5" /></button>
      </header>

      <div ref={listRef} onScroll={onScroll} className="flex-1 overflow-y-auto px-3 pb-4 sm:px-4" role="log" aria-live="polite" aria-label={t('dashboard:groups.pageTitle')}>
        {hasMore && <div className="pt-3 text-center"><Button size="sm" variant="ghost" onClick={loadOlder}>{t('common:loading')}</Button></div>}
        {messages.length === 0 ? (
          <div className="mx-auto mt-16 max-w-sm text-center">
            <span className="mx-auto grid size-12 place-items-center rounded-2xl bg-peach text-brand-ink"><Users className="size-6" aria-hidden /></span>
            <p className="mt-3 font-extrabold">{t('dashboard:groups.emptyMessages')}</p>
            <p className="mt-1 text-sm text-subtle">{t('dashboard:groups.privacyBanner')}</p>
          </div>
        ) : <ul>{rows}</ul>}
      </div>

      <form onSubmit={send} className="border-t border-line bg-white px-3 py-2.5 sm:px-4" style={{ paddingBottom: 'max(10px, env(safe-area-inset-bottom))' }}>
        {info.me.role === 'organiser' && (
          <label className="mb-2 inline-flex cursor-pointer items-center gap-2 text-xs font-bold text-subtle">
            <input type="checkbox" checked={asAnnouncement} onChange={(e) => setAsAnnouncement(e.target.checked)} className="size-4 accent-[#F26A2E]" />
            <Megaphone className="size-3.5" aria-hidden />{t('dashboard:groups.announcement')}
          </label>
        )}
        <div className="flex items-end gap-2">
          <label htmlFor="group-msg" className="sr-only">{t('dashboard:groups.messagePlaceholder')}</label>
          <textarea id="group-msg" value={text} onChange={(e) => { setText(e.target.value); notifyTyping(Boolean(e.target.value.trim())); }} rows={1} maxLength={MAX}
            onBlur={() => notifyTyping(false)}
            onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send(); } }}
            placeholder={asAnnouncement ? t('dashboard:groups.announcement') : t('dashboard:groups.messagePlaceholder')}
            className="max-h-32 min-h-11 min-w-0 flex-1 resize-none rounded-2xl border border-line bg-ivory/60 px-3.5 py-2.5 text-base focus:border-brand focus:outline-none focus:ring-4 focus:ring-brand/10 sm:text-[15px]" />
          <button type="submit" disabled={!text.trim() || sending} className="grid size-11 shrink-0 place-items-center rounded-full bg-action text-white transition hover:bg-action-hover disabled:opacity-40" aria-label={t('dashboard:groups.sendMessage')}>
            <SendHorizontal className="size-5" />
          </button>
        </div>
        {typingUsers.length > 0 && (
          <p className="mt-1 text-[11px] font-semibold text-brand-ink">{t('dashboard:groups.typing', { names: typingUsers.join(', ') })}</p>
        )}
        <p className="mt-1 flex justify-between gap-2 text-[11px] text-subtle">
          <span>{t('dashboard:groups.privacyBanner')}</span>
          {text.length > MAX * 0.8 && <span className="num shrink-0">{text.length}/{MAX}</span>}
        </p>
      </form>

      <Drawer open={drawer} onClose={() => setDrawer(false)} title={t('dashboard:groupsExtra.groupInfoTitle')}>
        <div className="space-y-6">
          <section>
            <p className="text-xs font-extrabold uppercase tracking-wider text-subtle">{t('dashboard:groupsExtra.tripHeading')}</p>
            <p className="mt-1 text-lg font-extrabold">{info.trip.title}</p>
            <p className="text-sm text-subtle">{info.trip.destination} · {dateRange(info.departure.startDate, info.departure.endDate)}</p>
            {(info.departure.pickupPoint || info.departure.reportingTime) && <p className="mt-1 text-sm">{t('dashboard:groupsExtra.pickupPrefix')} {[info.departure.pickupPoint, info.departure.reportingTime].filter(Boolean).join(', ')}</p>}
            <p className="mt-1 text-sm">{t('dashboard:groupsExtra.organisedByPrefix')} <Link to={`/organisers/${info.organiser.slug}`} className="font-bold text-brand-ink hover:underline">{info.organiser.name}</Link></p>
          </section>
          {info.pinned.length > 0 && (
            <section>
              <p className="flex items-center gap-1.5 text-xs font-extrabold uppercase tracking-wider text-subtle"><Pin className="size-3.5" aria-hidden />{t('dashboard:groupsExtra.pinnedUpdates')}</p>
              <ul className="mt-2 space-y-2">{info.pinned.map((p) => <li key={p._id} className="rounded-xl bg-sand p-3 text-sm"><p className="font-bold">{p.title}</p><p className="mt-0.5 whitespace-pre-line text-subtle">{p.body}</p></li>)}</ul>
            </section>
          )}
          <section>
            <p className="text-xs font-extrabold uppercase tracking-wider text-subtle">{t('dashboard:groupsExtra.membersHeading', { count: info.members.length })}</p>
            <ul className="mt-2 space-y-1">
              {info.members.map((m) => (
                <li key={m._id} className="flex items-center gap-2 rounded-xl px-2 py-1.5">
                  <span className={cx('grid size-8 shrink-0 place-items-center rounded-full text-sm font-extrabold', m.role === 'organiser' ? 'bg-ink text-white' : 'bg-peach text-brand-ink')}>{m.name[0]}</span>
                  <span className="min-w-0 flex-1 truncate font-semibold">{m.name}</span>
                  {m.role === 'organiser' && <span className="shrink-0 text-xs font-bold text-subtle">{t('dashboard:groups.organiserBadge')}</span>}
                  {String(m._id) === String(user?._id) && <span className="shrink-0 text-xs text-subtle">{t('dashboard:groupsExtra.youTag')}</span>}
                </li>
              ))}
            </ul>
            <p className="mt-2 text-xs text-subtle">{t('dashboard:groupsExtra.privacyNote')}</p>
          </section>
          <section className="space-y-2 border-t border-line pt-4">
            <Button variant="secondary" className="w-full" onClick={toggleMute}>{info.me.muted ? <><Bell className="size-4" />{t('dashboard:groups.unmute')}</> : <><BellOff className="size-4" />{t('dashboard:groups.mute')}</>}</Button>
            <p className="text-xs text-subtle">{t('dashboard:groupsExtra.muteHint')}</p>
            {info.me.canLeave && <Button variant="danger" className="w-full" onClick={() => setLeaving(true)}><LogOut className="size-4" />{t('dashboard:groups.leaveGroup')}</Button>}
          </section>
        </div>
      </Drawer>

      <ReportDialog departureId={departureId} message={reporting} onClose={() => setReporting(null)} />
      <Dialog open={leaving} onClose={() => setLeaving(false)} title={t('dashboard:groupsExtra.leaveConfirmTitle')} size="sm"
        footer={<><Button variant="ghost" onClick={() => setLeaving(false)}>{t('dashboard:groupsExtra.stayBtn')}</Button><Button variant="danger" onClick={leave}>{t('dashboard:groups.leaveGroup')}</Button></>}>
        <p className="text-[15px]">{t('dashboard:groupsExtra.leaveConfirmBody')}</p>
      </Dialog>
    </div>
  );
}

function ReportDialog({ departureId, message, onClose }) {
  const { t } = useTranslation(['dashboard', 'common']);
  const [reason, setReason] = useState('');
  const [details, setDetails] = useState('');
  const [busy, setBusy] = useState(false);
  const submit = async () => {
    if (!reason) { toast.error(t('dashboard:groupsExtra.chooseReasonToast')); return; }
    setBusy(true);
    try {
      await api.post(`/groups/${departureId}/messages/${message._id}/report`, { reason, details });
      toast.success(t('dashboard:groupsExtra.reportThanksToast'));
      setReason(''); setDetails(''); onClose();
    } catch (e) { toast.error(e.message); } finally { setBusy(false); }
  };
  return (
    <Dialog open={Boolean(message)} onClose={onClose} title={t('dashboard:groupsExtra.reportTitle')} description={t('dashboard:groupsExtra.reportDesc')}
      footer={<><Button variant="ghost" onClick={onClose}>{t('common:cancel')}</Button><Button onClick={submit} loading={busy}><Flag className="size-4" />{t('dashboard:groupsExtra.sendReport')}</Button></>}>
      {message && <p className="mb-4 break-words rounded-xl bg-sand p-3 text-sm italic">“{message.body}”</p>}
      <PreferenceSelector legend={t('dashboard:groupsExtra.whatsWrongLegend')} options={[['harassment', t('dashboard:groupsExtra.reasons.harassment')], ['spam', t('dashboard:groupsExtra.reasons.spam')], ['safety', t('dashboard:groupsExtra.reasons.safety')], ['fraud', t('dashboard:groupsExtra.reasons.fraud')], ['other', t('dashboard:groupsExtra.reasons.other')]].map(([value, label]) => ({ value, label }))} value={reason} onChange={setReason} />
      <label htmlFor="report-details" className="mt-4 block text-sm font-bold">{t('dashboard:groupsExtra.detailsOptionalLabel')}</label>
      <textarea id="report-details" value={details} onChange={(e) => setDetails(e.target.value)} rows={3} maxLength={1000} className="mt-1.5 w-full rounded-xl border border-line p-3 text-base focus:border-brand focus:outline-none sm:text-[15px]" />
    </Dialog>
  );
}
