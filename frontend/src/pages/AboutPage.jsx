import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import {
  ArrowRight, BadgeCheck, Compass, Globe, HeartHandshake, Mail, MapPinned, Scale, ShieldCheck, Sparkles, Users,
} from 'lucide-react';
import { Button } from '../components/ui';
import usePageTitle from '../lib/usePageTitle';
import { LandscapeArt } from '../scenes';

export default function AboutPage() {
  const { t } = useTranslation(['common', 'trips']);
  usePageTitle(t('common:aboutPage.pageTitle'));

  const pillars = [
    [Scale, t('common:aboutPage.pillar1Title'), t('common:aboutPage.pillar1Desc')],
    [BadgeCheck, t('common:aboutPage.pillar2Title'), t('common:aboutPage.pillar2Desc')],
    [ShieldCheck, t('common:aboutPage.pillar3Title'), t('common:aboutPage.pillar3Desc')],
    [Globe, t('common:aboutPage.pillar4Title'), t('common:aboutPage.pillar4Desc')],
  ];

  const stats = [
    [Compass, t('common:aboutPage.stat1Value'), t('common:aboutPage.stat1Label')],
    [Sparkles, t('common:aboutPage.stat2Value'), t('common:aboutPage.stat2Label')],
    [Users, t('common:aboutPage.stat3Value'), t('common:aboutPage.stat3Label')],
  ];

  return (
    <div className="pb-10">
      <section className="mx-auto grid max-w-7xl items-center gap-10 px-4 py-10 sm:px-6 lg:grid-cols-2 lg:px-10 xl:px-14 lg:py-16">
        <div className="min-w-0">
          <p className="inline-flex items-center gap-2 rounded-full bg-peach px-3.5 py-1.5 text-xs font-extrabold uppercase tracking-wider text-brand-ink">
            <Compass className="size-3.5 shrink-0" aria-hidden />
            {t('common:aboutPage.eyebrow')}
          </p>
          <h1 className="mt-4 text-3xl font-extrabold leading-[1.06] tracking-[-0.03em] sm:text-[54px]">
            {t('common:aboutPage.title')}
          </h1>
          <p className="mt-5 max-w-xl text-[17px] leading-relaxed text-subtle">
            {t('common:aboutPage.subtitle')}
          </p>
          <div className="mt-7 flex flex-wrap gap-3">
            <Button size="lg" to="/trips">
              {t('common:aboutPage.exploreCta')}
              <ArrowRight className="size-4" />
            </Button>
            <Button size="lg" variant="secondary" to="/how-it-works">
              {t('common:aboutPage.howCta')}
            </Button>
          </div>
        </div>

        <div className="relative min-w-0">
          <LandscapeArt
            slug="rivers-valleys"
            className="aspect-[4/3] w-full overflow-hidden rounded-[32px] ring-1 ring-black/5 lg:aspect-[5/4] [&>svg]:size-full"
          />
          <div className="glass mt-4 grid gap-3 rounded-3xl p-4 shadow-soft sm:grid-cols-3 sm:p-5 xl:absolute xl:inset-x-6 xl:bottom-6 xl:mt-0 xl:shadow-lift">
            {stats.map(([Icon, value, label]) => (
              <div key={label} className="min-w-0 rounded-2xl bg-white/90 p-3.5 ring-1 ring-line/60">
                <Icon className="size-4 shrink-0 text-brand" aria-hidden />
                <p className="mt-2 break-words text-base font-extrabold text-ink sm:text-lg">{value}</p>
                <p className="break-words text-xs font-semibold text-subtle">{label}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      <section aria-labelledby="about-mission" className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-10 xl:px-14">
        <div className="grid gap-6 rounded-[32px] bg-sand p-6 sm:p-10 lg:grid-cols-[1.15fr_1fr]">
          <div>
            <p className="text-xs font-extrabold uppercase tracking-[0.16em] text-brand-ink">
              {t('common:aboutPage.missionEyebrow')}
            </p>
            <h2 id="about-mission" className="mt-2 text-2xl font-extrabold leading-tight sm:text-3xl">
              {t('common:aboutPage.missionTitle')}
            </h2>
            <p className="mt-3 text-[15.5px] leading-relaxed text-subtle">
              {t('common:aboutPage.missionBody1')}
            </p>
            <p className="mt-3 text-[15.5px] leading-relaxed text-subtle">
              {t('common:aboutPage.missionBody2')}
            </p>
          </div>

          <div className="rounded-3xl bg-white p-6 ring-1 ring-line">
            <p className="text-xs font-extrabold uppercase tracking-wider text-brand-ink">
              {t('common:aboutPage.principlesHeading')}
            </p>
            <ul className="mt-4 space-y-3 text-sm font-semibold text-ink/85">
              {[
                t('common:aboutPage.principle1'),
                t('common:aboutPage.principle2'),
                t('common:aboutPage.principle3'),
                t('common:aboutPage.principle4'),
              ].map((item) => (
                <li key={item} className="flex items-start gap-2.5">
                  <HeartHandshake className="mt-0.5 size-4 shrink-0 text-brand" aria-hidden />
                  <span>{item}</span>
                </li>
              ))}
            </ul>
          </div>
        </div>
      </section>

      <section aria-labelledby="about-pillars" className="mx-auto mt-16 max-w-7xl px-4 sm:px-6 lg:px-10 xl:px-14">
        <div className="max-w-2xl">
          <p className="text-xs font-extrabold uppercase tracking-[0.16em] text-brand-ink">
            {t('common:aboutPage.pillarsEyebrow')}
          </p>
          <h2 id="about-pillars" className="mt-1 text-3xl font-extrabold leading-tight sm:text-4xl">
            {t('common:aboutPage.pillarsTitle')}
          </h2>
        </div>
        <div className="mt-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {pillars.map(([Icon, title, desc]) => (
            <div key={title} className="rounded-3xl border border-line bg-white p-6">
              <div className="grid size-11 place-items-center rounded-2xl bg-peach text-brand-ink">
                <Icon className="size-5" aria-hidden />
              </div>
              <h3 className="mt-4 text-lg font-extrabold">{title}</h3>
              <p className="mt-1.5 text-[15px] leading-relaxed text-subtle">{desc}</p>
            </div>
          ))}
        </div>
      </section>

      <section aria-labelledby="about-project-meta" className="mx-auto mt-16 max-w-7xl px-4 sm:px-6 lg:px-10 xl:px-14">
        <div className="rounded-[32px] border border-line bg-white p-6 sm:p-8 lg:p-10">
          <div className="max-w-3xl">
            <p className="text-xs font-extrabold uppercase tracking-[0.16em] text-brand-ink">
              {t('common:aboutPage.projectEyebrow')}
            </p>
            <h2 id="about-project-meta" className="mt-1 text-2xl font-extrabold leading-tight sm:text-3xl">
              {t('common:aboutPage.projectTitle')}
            </h2>
            <p className="mt-3 text-[15.5px] leading-relaxed text-subtle">
              {t('common:aboutPage.projectBio')}
            </p>
          </div>
          <dl className="mt-6 grid gap-4 border-t border-line pt-6 sm:grid-cols-2 lg:grid-cols-4">
            <div className="min-w-0">
              <dt className="text-xs font-extrabold uppercase tracking-wider text-subtle">{t('common:aboutPage.maintainerLabel')}</dt>
              <dd className="mt-1 break-words text-sm font-bold text-ink">{t('common:aboutPage.maintainerValue')}</dd>
            </div>
            <div className="min-w-0">
              <dt className="text-xs font-extrabold uppercase tracking-wider text-subtle">{t('common:aboutPage.academicLabel')}</dt>
              <dd className="mt-1 break-words text-sm font-bold text-ink">{t('common:aboutPage.academicValue')}</dd>
            </div>
            <div className="min-w-0">
              <dt className="text-xs font-extrabold uppercase tracking-wider text-subtle">{t('common:aboutPage.sourceLabel')}</dt>
              <dd className="mt-1 min-w-0 break-all text-sm font-bold text-brand-ink">
                <a href="https://github.com/aditya-vijayvargiya-web/minor-travex" target="_blank" rel="noreferrer noopener" className="underline-offset-2 hover:underline">
                  github.com/aditya-vijayvargiya-web/minor-travex
                </a>
              </dd>
            </div>
            <div className="min-w-0">
              <dt className="text-xs font-extrabold uppercase tracking-wider text-subtle">{t('common:aboutPage.licenseLabel')}</dt>
              <dd className="mt-1 break-words text-sm font-bold text-ink">AGPL-3.0-only</dd>
            </div>
          </dl>
        </div>
      </section>

      <section className="mx-auto mt-16 max-w-7xl px-4 sm:px-6 lg:px-10 xl:px-14">
        <div className="flex flex-col justify-between gap-6 rounded-[32px] bg-ink px-5 py-8 text-white sm:px-6 sm:py-10 lg:flex-row lg:items-center lg:px-12">
          <div className="min-w-0 max-w-2xl">
            <p className="text-xs font-extrabold uppercase tracking-[0.16em] text-brand-soft">
              {t('common:aboutPage.contactEyebrow')}
            </p>
            <h2 className="mt-2 text-2xl font-extrabold sm:text-3xl">
              {t('common:aboutPage.contactTitle')}
            </h2>
            <p className="mt-2 text-white/80">
              {t('common:aboutPage.contactSubtitle')}
            </p>
            <p className="mt-4 inline-flex max-w-full min-w-0 flex-wrap items-center gap-2 text-sm font-semibold text-brand-soft">
              <Mail className="size-4 shrink-0" aria-hidden />
              <a href="mailto:adityavijayvargiya2012@gmail.com" className="min-w-0 break-all underline-offset-2 hover:underline">
                adityavijayvargiya2012@gmail.com
              </a>
            </p>
          </div>
          <div className="flex flex-wrap gap-3">
            <Button size="lg" to="/plan">
              <MapPinned className="size-4" />
              {t('common:aboutPage.planCta')}
            </Button>
            <Link
              to="/partners"
              className="inline-flex min-h-12 items-center gap-2 rounded-full bg-white/10 px-6 py-2.5 text-sm font-extrabold text-white transition hover:bg-white/20"
            >
              {t('common:aboutPage.partnersCta')}
              <ArrowRight className="size-4" />
            </Link>
          </div>
        </div>
      </section>
    </div>
  );
}
