import { useTranslation } from 'react-i18next';
import { Search, CalendarCheck, UserCheck, Megaphone, Sparkles, ClipboardList, Send, ShieldCheck, BadgeCheck, FileWarning, Flag } from 'lucide-react';
import { Button } from '../components/ui';
import usePageTitle from '../lib/usePageTitle';

const TRAVELLER = [
  [Search, 'discoverTitle', 'discoverDesc'],
  [CalendarCheck, 'requestTitle', 'requestDesc'],
  [UserCheck, 'confirmTitle', 'confirmDesc'],
  [Megaphone, 'updatesTitle', 'updatesDesc'],
];
const OPERATOR = [
  [Sparkles, 'pasteTitle', 'pasteDesc'],
  [ClipboardList, 'reviewTitle', 'reviewDesc'],
  [Send, 'shareTitle', 'shareDesc'],
  [CalendarCheck, 'manageTitle', 'manageDesc'],
];
const TRUST = [
  [BadgeCheck, 'verifiedTitle', 'verifiedDesc'],
  [FileWarning, 'termsTitle', 'termsDesc'],
  [ShieldCheck, 'reviewsTitle', 'reviewsDesc'],
  [Flag, 'reportTitle', 'reportDesc'],
];

function Steps({ items, section, t }) {
  return (
    <ol className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
      {items.map(([Icon, titleKey, descKey], i) => (
        <li key={titleKey} className="rounded-3xl border border-line bg-white p-6">
          <div className="flex items-center justify-between"><div className="grid size-11 place-items-center rounded-2xl bg-peach text-brand-ink"><Icon className="size-5" /></div><span className="num text-3xl font-extrabold text-line">0{i + 1}</span></div>
          <h3 className="mt-5 text-lg font-extrabold">{t(`common:helpPage.${section}.${titleKey}`)}</h3>
          <p className="mt-2 text-[15px] leading-relaxed text-subtle">{t(`common:helpPage.${section}.${descKey}`)}</p>
        </li>
      ))}
    </ol>
  );
}

export default function HowItWorksPage() {
  const { t } = useTranslation(['common', 'trips']);
  usePageTitle(t('common:helpPage.pageTitle'));
  return (
    <div className="mx-auto w-full px-4 py-10 sm:px-6 lg:px-10 xl:px-14 lg:py-16">
      <div className="max-w-3xl">
        <p className="text-sm font-extrabold uppercase tracking-wider text-brand-ink">{t('common:helpPage.eyebrow')}</p>
        <h1 className="mt-2 text-4xl font-extrabold leading-tight sm:text-5xl">{t('common:helpPage.title')}</h1>
        <p className="mt-3 text-[16px] text-subtle">{t('common:helpPage.subtitle')}</p>
      </div>
      <section className="mt-12"><h2 className="mb-5 text-2xl font-extrabold">{t('trips:home.how.eyebrow')}</h2><Steps items={TRAVELLER} section="travellerSteps" t={t} /><Button className="mt-6" to="/trips">{t('trips:catalog.pageTitle')}</Button></section>
      <section className="mt-16"><h2 className="mb-5 text-2xl font-extrabold">{t('common:partnersPage.eyebrow')}</h2><Steps items={OPERATOR} section="operatorSteps" t={t} /><Button className="mt-6" to="/partners">{t('common:partnersPage.listYourTrips')}</Button></section>
      <section id="trust" className="mt-16 scroll-mt-24 rounded-[32px] bg-sand p-4 sm:p-10">
        <h2 className="text-2xl font-extrabold">{t('common:helpPage.trustId')}</h2>
        <div className="mt-6 grid gap-4 sm:grid-cols-2">
          {TRUST.map(([Icon, titleKey, descKey]) => (
            <div key={titleKey} className="flex flex-col gap-3 rounded-2xl bg-white p-4 ring-1 ring-line sm:flex-row sm:gap-4 sm:p-5">
              <Icon className="size-6 shrink-0 text-brand" />
              <div className="min-w-0"><h3 className="font-extrabold">{t(`common:helpPage.trustItems.${titleKey}`)}</h3><p className="mt-1 text-[15px] leading-relaxed text-subtle">{t(`common:helpPage.trustItems.${descKey}`)}</p></div>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}
