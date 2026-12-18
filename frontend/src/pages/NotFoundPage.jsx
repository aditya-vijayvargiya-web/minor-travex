import { Compass } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { Button, EmptyState } from '../components/ui';

export default function NotFoundPage() {
  const { t } = useTranslation('common');
  return (
    <div className="mx-auto max-w-2xl px-4 py-24">
      <EmptyState icon={Compass} title={t('states.notFoundTitle')} action={<Button to="/">{t('states.backHome')}</Button>}>
        {t('states.notFoundCopy')}
      </EmptyState>
    </div>
  );
}
