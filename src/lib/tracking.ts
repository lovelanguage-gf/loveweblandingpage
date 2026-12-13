import { CONFIG } from "@/lib/config";

type TrackingParams = Record<string, string | number | undefined>;

declare global {
  interface Window {
    fbq?: (...args: unknown[]) => void;
    gtag?: (...args: unknown[]) => void;
    clarity?: (...args: unknown[]) => void;
    dataLayer?: unknown[];
    __trackedPurchases?: Set<string>;
  }
}

const metaPixelId = import.meta.env["VITE_META_PIXEL_ID"]?.trim();
const gaMeasurementId = import.meta.env["VITE_GA_MEASUREMENT_ID"]?.trim();
let checkoutStarted = false;

function isAdminPath() {
  return typeof window !== "undefined" && window.location.pathname.startsWith("/admin");
}

export function trackPageView(url: string) {
  if (isAdminPath()) return;
  const pageUrl = new URL(url, window.location.origin).href;
  try {
    if (metaPixelId) window.fbq?.("track", "PageView");
  } catch {
    // Tracking must never interrupt storefront navigation.
  }
  try {
    if (gaMeasurementId) {
      window.gtag?.("event", "page_view", {
        page_location: pageUrl,
        page_path: new URL(pageUrl).pathname + new URL(pageUrl).search,
      });
    }
  } catch {
    // Tracking must never interrupt storefront navigation.
  }
}

export function trackInitiateCheckout() {
  if (isAdminPath() || checkoutStarted) return;
  checkoutStarted = true;
  const value = CONFIG.PRICE_EGP;
  const currency = CONFIG.CURRENCY;
  try {
    if (metaPixelId) window.fbq?.("track", "InitiateCheckout", { value, currency });
  } catch {
    // Tracking must never interrupt the checkout flow.
  }
  try {
    if (gaMeasurementId) window.gtag?.("event", "begin_checkout", { value, currency });
  } catch {
    // Tracking must never interrupt the checkout flow.
  }
  try {
    window.clarity?.("event", "InitiateCheckout");
  } catch {
    // Tracking must never interrupt the checkout flow.
  }
}

export function trackPurchase(value: number, currency: string, transactionId?: string) {
  if (isAdminPath()) return;
  if (transactionId) {
    window.__trackedPurchases ??= new Set<string>();
    if (window.__trackedPurchases.has(transactionId)) return;
    window.__trackedPurchases.add(transactionId);
  }
  const params: TrackingParams = {
    value,
    currency,
    ...(transactionId ? { transaction_id: transactionId } : {}),
  };
  try {
    if (metaPixelId) {
      window.fbq?.(
        "track",
        "Purchase",
        params,
        ...(transactionId ? [{ eventID: transactionId }] : []),
      );
    }
  } catch {
    // Tracking must never interrupt the checkout flow.
  }
  try {
    if (gaMeasurementId) {
      window.gtag?.("event", "purchase", {
        ...params,
        items: [
          {
            item_id: "custom_gift_website",
            item_name: "موقع هدية مخصص",
            price: value,
            quantity: 1,
          },
        ],
      });
    }
  } catch {
    // Tracking must never interrupt the checkout flow.
  }
  try {
    window.clarity?.("event", "Purchase");
  } catch {
    // Tracking must never interrupt the checkout flow.
  }
}
