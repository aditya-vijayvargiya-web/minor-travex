import { Megaphone, MoreHorizontal } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { time as formatTime } from '../lib/format';
import { cx } from './ui';

export default function MessageBubble({ m, message, showAuthor = true, onReport }) {
  const { t } = useTranslation(['dashboard', 'common']);
  const item = m || message;
  if (!item) return null;

  const authorName = item.author?.name || t('dashboard:groups.pageTitle');
  const authorRole = item.author?.role;

  if (item.kind === 'announcement') {
    return (
      <li className="my-3 rounded-2xl bg-peach/65 p-4 ring-1 ring-[#f8cfb2]">
        <p className="flex flex-wrap items-center gap-1.5 text-xs font-extrabold uppercase tracking-wider text-action-hover">
          <Megaphone className="size-3.5 shrink-0" aria-hidden /><span className="min-w-0 break-words">{t('dashboard:groups.announcement')} · {authorName}</span>
        </p>
        <p className={cx('mt-1.5 whitespace-pre-line text-[15px] [overflow-wrap:anywhere]', item.hidden && 'italic text-subtle')}>
          {item.body}
        </p>
        <p className="mt-1.5 text-[11px] text-subtle">
          <time dateTime={item.createdAt}>{formatTime(item.createdAt)}</time>
        </p>
      </li>
    );
  }

  return (
    <li className={cx('group flex flex-col', item.mine ? 'items-end' : 'items-start', showAuthor ? 'mt-3' : 'mt-1')}>
      {showAuthor && !item.mine && (
        <p className="mb-0.5 px-1 text-xs font-bold text-subtle">
          {authorName}
          {authorRole === 'organiser' && (
            <span className="ml-1 rounded-full bg-ink px-1.5 py-0.5 text-[10px] text-white">{t('dashboard:groups.organiserBadge')}</span>
          )}
        </p>
      )}
      <div className="flex max-w-[88%] items-end gap-1 sm:max-w-[70%]">
        {!item.mine && !item.hidden && onReport && (
          <button
            type="button"
            onClick={() => onReport(item)}
            className="order-last grid size-9 shrink-0 place-items-center rounded-full text-subtle opacity-70 hover:bg-sand hover:opacity-100 focus:opacity-100 sm:size-7 [@media(hover:hover)]:sm:opacity-0 [@media(hover:hover)]:sm:group-hover:opacity-100"
            aria-label={t('dashboard:groups.reportFrom', { name: authorName })}
          >
            <MoreHorizontal className="size-4" />
          </button>
        )}
        <div
          className={cx(
            'min-w-0 rounded-2xl px-3.5 py-2 text-[15px] leading-snug [overflow-wrap:anywhere]',
            item.mine
              ? 'rounded-br-md bg-action text-white'
              : authorRole === 'organiser'
                ? 'rounded-bl-md bg-ink text-white'
                : 'rounded-bl-md bg-white ring-1 ring-line',
            item.hidden && 'italic opacity-70',
            item.pending && 'opacity-60',
          )}
        >
          <p className="whitespace-pre-line">{item.body}</p>
          <p className={cx('mt-0.5 text-right text-[10px]', item.mine || authorRole === 'organiser' ? 'text-white/75' : 'text-subtle')}>
            <time dateTime={item.createdAt}>{item.pending ? t('dashboard:groups.sending') : formatTime(item.createdAt)}</time>
          </p>
        </div>
      </div>
    </li>
  );
}
