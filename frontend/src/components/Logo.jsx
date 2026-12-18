import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { cx } from './ui';

export function LogoMark({ className }) {
  return (
    <svg viewBox="0 0 32 32" className={cx('size-8', className)} aria-hidden>
      <rect width="32" height="32" rx="9" fill="#F26A2E" />
      <path d="M8 9h16M16 9v14" fill="none" stroke="#fff" strokeWidth="2.6" strokeLinecap="round" />
      <path d="M9 22l7-7 7 7" fill="none" stroke="#FFE5D2" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />
      <circle cx="24" cy="9" r="2.2" fill="#241F1B" />
    </svg>
  );
}

export default function Logo({ to = '/', light, className }) {
  const { t } = useTranslation('common');
  return (
    <Link to={to} className={cx('group inline-flex items-center gap-2.5', className)}>
      <LogoMark className="transition-transform duration-300 group-hover:-rotate-6" />
      <span className={cx('flex items-baseline text-[22px] font-extrabold leading-none tracking-[-0.04em]', light ? 'text-white' : 'text-ink')}>
        Trave<span className="text-brand">X</span>
      </span>
      <span className="sr-only"> {t('ui.homeSr')}</span>
    </Link>
  );
}
