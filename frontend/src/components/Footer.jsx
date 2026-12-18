import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { Mail, ShieldCheck } from 'lucide-react';
import Logo from './Logo';

export default function Footer() {
  const { t } = useTranslation();
  const cols = [
    {
      title: t('footer.discoverTitle'),
      links: [
        [t('footer.exploreTrips'), '/trips'],
        [t('footer.compareTrips'), '/compare'],
        [t('footer.aiFinder'), '/decide'],
        [t('footer.exploreIndia'), '/india'],
      ],
    },
    {
      title: t('footer.organizersTitle'),
      links: [
        [t('footer.becomeOrganizer'), '/partners'],
        [t('footer.aiStudio'), '/partners#studio'],
        [t('footer.organizerLogin'), '/login'],
      ],
    },
    {
      title: t('footer.safetyTitle'),
      links: [
        [t('footer.trustedContacts'), '/me/trips?tab=contacts'],
        [t('footer.howItWorks'), '/how-it-works'],
        [t('footer.trustSafety'), '/how-it-works#trust'],
        [t('footer.aboutTraveX'), '/about'],
      ],
    },
  ];

  return (
    <footer className="mt-14 border-t border-line bg-sand/70 sm:mt-20 lg:mt-24">
      <div className="mx-auto grid w-full grid-cols-1 gap-8 px-4 py-10 sm:grid-cols-2 sm:gap-10 sm:px-6 sm:py-14 lg:grid-cols-[1.5fr_repeat(3,1fr)] lg:px-10 xl:px-14">
        <div className="min-w-0">
          <Logo />
          <p className="mt-3 text-sm font-extrabold text-brand-ink">{t('tagline')}</p>
          <p className="mt-2 max-w-xs text-[15px] leading-relaxed text-subtle">
            {t('footer.description')}
          </p>
          <p className="mt-4 inline-flex max-w-full min-w-0 items-center gap-2 text-sm font-semibold text-subtle">
            <Mail className="size-4 shrink-0 text-brand" aria-hidden />
            <a href="mailto:adityavijayvargiya2012@gmail.com" className="min-w-0 break-all hover:text-brand-ink">adityavijayvargiya2012@gmail.com</a>
          </p>
        </div>
        {cols.map((c) => (
          <div key={c.title} className="min-w-0">
            <h3 className="text-sm font-extrabold uppercase tracking-wider text-ink/70">{c.title}</h3>
            <ul className="mt-4 space-y-2.5">
              {c.links.map(([label, to]) => (
                <li key={label}><Link to={to} className="text-[15px] font-medium text-subtle transition hover:text-brand-ink">{label}</Link></li>
              ))}
            </ul>
          </div>
        ))}
      </div>
      <div className="border-t border-line">
        <div className="mx-auto flex w-full flex-col gap-2 px-4 py-6 pb-[calc(1.5rem+env(safe-area-inset-bottom))] text-[13px] text-subtle sm:flex-row sm:items-center sm:justify-between sm:px-6 lg:px-10 xl:px-14">
          <p className="min-w-0">{t('footer.copyright', { year: new Date().getFullYear() })}</p>
          <p className="inline-flex min-w-0 items-center gap-1.5"><ShieldCheck className="size-4 shrink-0 text-brand" aria-hidden /><span>{t('footer.demoNotice')}</span></p>
        </div>
      </div>
    </footer>
  );
}
