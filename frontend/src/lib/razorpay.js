import i18n from '../i18n/index.js';

let scriptPromise = null;

export function loadRazorpayCheckout() {
  if (typeof window === 'undefined') return Promise.reject(new Error(i18n.t('common:razorpay.requiresBrowser')));
  if (window.Razorpay) return Promise.resolve(window.Razorpay);
  if (scriptPromise) return scriptPromise;

  scriptPromise = new Promise((resolve, reject) => {
    const existing = document.querySelector('script[src="https://checkout.razorpay.com/v1/checkout.js"]');
    if (existing) {
      existing.addEventListener('load', () => resolve(window.Razorpay));
      existing.addEventListener('error', () => {
        scriptPromise = null;
        reject(new Error(i18n.t('common:razorpay.loadFailed')));
      });
      return;
    }
    const script = document.createElement('script');
    script.src = 'https://checkout.razorpay.com/v1/checkout.js';
    script.async = true;
    script.onload = () => {
      if (window.Razorpay) resolve(window.Razorpay);
      else {
        scriptPromise = null;
        reject(new Error(i18n.t('common:razorpay.initFailed')));
      }
    };
    script.onerror = () => {
      scriptPromise = null;
      reject(new Error(i18n.t('common:razorpay.networkFailed')));
    };
    document.head.appendChild(script);
  });

  return scriptPromise;
}
