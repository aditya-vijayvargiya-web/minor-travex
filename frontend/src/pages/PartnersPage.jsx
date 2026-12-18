import { useTranslation } from 'react-i18next';
import { ArrowRight, BadgeCheck, CalendarRange, ClipboardList, Download, FileText, Link2, Megaphone, Search, ShieldCheck, Sparkles, Users, Wallet, X, Check } from 'lucide-react';
import { Button } from '../components/ui';
import { useAuth } from '../lib/auth';
import usePageTitle from '../lib/usePageTitle';
import { LandscapeArt } from '../scenes';

const VALUE_ICONS = [Link2, Search, Sparkles, CalendarRange, ClipboardList];

export default function PartnersPage() {
  const { t } = useTranslation('common');
  usePageTitle(t('partnersPage.pageTitle'));
  const { user } = useAuth();
  const valueItems = t('partnersPage.valueItems', { returnObjects: true, defaultValue: [] });
  const stepItems = t('partnersPage.steps', { returnObjects: true, defaultValue: [] });
  const bullets = t('partnersPage.bullets', { returnObjects: true, defaultValue: [] });
  const sampleTags = t('partnersPage.sampleTags', { returnObjects: true, defaultValue: [] });
  const includedItems = t('partnersPage.includedItems', { returnObjects: true, defaultValue: [] });
  const dontItems = t('partnersPage.dontItems', { returnObjects: true, defaultValue: [] });
  const cta = user?.role === 'operator'
    ? { to: '/operator', label: t('partnersPage.openDashboard') }
    : user ? { to: '/register?role=operator', label: t('partnersPage.listYourTrips') }
      : { to: '/register?role=operator', label: t('partnersPage.listYourTrips') };

  return (
    <div className="pb-8">
      <section className="mx-auto grid max-w-7xl items-center gap-10 px-4 py-10 sm:px-6 lg:grid-cols-2 lg:px-10 xl:px-14 lg:py-16">
        <div className="min-w-0">
          <p className="text-sm font-extrabold uppercase tracking-wider text-brand-ink">{t('partnersPage.eyebrow')}</p>
          <h1 className="mt-2 break-words text-4xl font-extrabold leading-[1.06] tracking-[-0.03em] sm:text-[58px]">{t('partnersPage.title')}</h1>
          <p className="mt-5 max-w-lg text-[17px] leading-relaxed text-subtle">{t('partnersPage.subtitle')}</p>
          <div className="mt-7 flex flex-wrap gap-3">
            <Button size="lg" to={cta.to}>{cta.label}<ArrowRight className="size-4" /></Button>
            <Button size="lg" variant="secondary" href="#how">{t('footer.howItWorks')}</Button>
          </div>
          {cta.note && <p className="mt-3 max-w-md text-sm text-subtle">{cta.note}</p>}
          <ul className="mt-8 grid gap-2 text-[15px] font-semibold sm:grid-cols-2">
            {(Array.isArray(bullets) ? bullets : []).map((x) => <li key={x} className="flex items-start gap-2"><Check className="mt-0.5 size-4 shrink-0 text-success" strokeWidth={3} />{x}</li>)}
          </ul>
        </div>
        <div className="relative min-w-0">
          <LandscapeArt slug="culture-heritage" className="aspect-[4/3] w-full overflow-hidden rounded-[32px] ring-1 ring-black/5 lg:aspect-[4/5] [&>svg]:size-full" />
          <div id="studio" className="glass mt-4 scroll-mt-24 rounded-3xl p-4 shadow-lift sm:absolute sm:inset-x-6 sm:bottom-6 sm:mt-0 sm:p-5">
            <p className="flex items-center gap-2 text-sm font-extrabold text-brand-ink"><Sparkles className="size-4 shrink-0" />{t('partnersPage.fromCaptionTitle')}</p>
            <p className="mt-2 line-clamp-3 rounded-2xl bg-white/80 p-3 text-[13px] italic text-subtle">“{t('partnersPage.sampleCaption')}”</p>
            <div className="mt-3 flex flex-wrap gap-1.5 text-[12px] font-bold">
              {(Array.isArray(sampleTags) ? sampleTags : []).map((item) => <span key={item} className="rounded-full bg-success-bg px-2.5 py-1 text-success">{item}</span>)}
            </div>
            <p className="mt-2 text-[11px] text-subtle">{t('partnersPage.captionHint')}</p>
          </div>
        </div>
      </section>

      <section aria-labelledby="value-h" className="mx-auto w-full max-w-7xl px-4 sm:px-6 lg:px-10 xl:px-14">
        <h2 id="value-h" className="max-w-2xl text-3xl font-extrabold leading-tight sm:text-4xl">{t('partnersPage.valueTitle')}</h2>
        <div className="mt-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {(Array.isArray(valueItems) ? valueItems : []).map((item, idx) => {
            const Icon = VALUE_ICONS[idx] || Link2;
            return (
              <div key={item.title} className="rounded-3xl border border-line bg-white p-6">
                <div className="grid size-11 place-items-center rounded-2xl bg-peach text-brand-ink"><Icon className="size-5" aria-hidden /></div>
                <h3 className="mt-4 text-lg font-extrabold">{item.title}</h3><p className="mt-1.5 text-[15px] leading-relaxed text-subtle">{item.desc}</p>
              </div>
            );
          })}
          <div className="rounded-3xl bg-ink p-6 text-white">
            <div className="grid size-11 place-items-center rounded-2xl bg-white/10 text-brand-soft"><Users className="size-5" aria-hidden /></div>
            <h3 className="mt-4 text-lg font-extrabold">{t('partnersPage.alsoIncluded')}</h3>
            <ul className="mt-2 space-y-1.5 text-[15px] text-white/85">
              {(Array.isArray(includedItems) ? includedItems : []).map((label, idx) => {
                const Icons = [Download, Wallet, Megaphone, FileText];
                const RowIcon = Icons[idx] || FileText;
                return <li key={label} className="flex gap-2"><RowIcon className="mt-1 size-4 shrink-0" aria-hidden />{label}</li>;
              })}
            </ul>
          </div>
        </div>
      </section>

      <section id="how" aria-labelledby="how-h" className="mx-auto mt-20 max-w-7xl scroll-mt-24 px-4 sm:px-6 lg:px-10 xl:px-14">
        <h2 id="how-h" className="text-3xl font-extrabold leading-tight sm:text-4xl">{t('partnersPage.howHeading')}</h2>
        <ol className="mt-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {(Array.isArray(stepItems) ? stepItems : []).map((st, i) => (
            <li key={st.title} className="rounded-3xl bg-sand p-6">
              <span className="grid size-9 place-items-center rounded-full bg-action text-sm font-extrabold text-white">{i + 1}</span>
              <h3 className="mt-4 font-extrabold">{st.title}</h3><p className="mt-1.5 text-[15px] text-subtle">{st.desc}</p>
            </li>
          ))}
        </ol>
      </section>

      <section aria-labelledby="honest-h" className="mx-auto mt-20 grid max-w-7xl gap-6 px-4 sm:px-6 lg:grid-cols-2 lg:px-10 xl:px-14">
        <div className="rounded-3xl border border-line bg-white p-6 sm:p-8">
          <h2 id="honest-h" className="flex items-center gap-2 text-2xl font-extrabold"><ShieldCheck className="size-6 text-brand" aria-hidden />{t('partnersPage.approvalTitle')}</h2>
          <p className="mt-3 text-[15px] leading-relaxed text-subtle">{t('partnersPage.approvalPrefix')} <span className="inline-flex items-center gap-1 font-bold text-ink"><BadgeCheck className="size-4 text-success" aria-hidden />{t('verified')}</span> {t('partnersPage.approvalSuffix')}</p>
        </div>
        <div className="rounded-3xl border border-line bg-white p-6 sm:p-8">
          <h2 className="text-2xl font-extrabold">{t('partnersPage.dontTitle')}</h2>
          <ul className="mt-3 space-y-2 text-[15px] text-subtle">
            {(Array.isArray(dontItems) ? dontItems : []).map((x) => <li key={x} className="flex gap-2"><X className="mt-0.5 size-4 shrink-0 text-danger" aria-hidden />{x}</li>)}
          </ul>
        </div>
      </section>

      <section className="mx-auto mt-20 max-w-7xl px-4 sm:px-6 lg:px-10 xl:px-14">
        <div className="flex flex-col items-start justify-between gap-6 rounded-[32px] bg-ink px-6 py-10 text-white sm:flex-row sm:items-center sm:px-12">
          <div className="min-w-0"><h2 className="text-3xl font-extrabold">{t('partnersPage.readyTitle')}</h2><p className="mt-2 text-white/75">{t('partnersPage.readySubtitle')}</p></div>
          <Button size="lg" to={cta.to} className="shrink-0">{cta.label}<ArrowRight className="size-4" /></Button>
        </div>
      </section>
    </div>
  );
}
