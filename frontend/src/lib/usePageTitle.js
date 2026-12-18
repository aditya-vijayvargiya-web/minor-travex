import { useEffect } from 'react';

export default function usePageTitle(title) {
  useEffect(() => {
    if (!title) return undefined;
    const prev = document.title;
    document.title = title.includes('TraveX') ? title : `${title} · TraveX`;
    return () => { document.title = prev; };
  }, [title]);
}
