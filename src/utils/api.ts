const DEFAULT_LIVE_API_BASE_URL = 'https://stoqwise.ai.studio';

const STATIC_FRONTEND_HOSTNAMES = new Set([
  'stoqwise.com.ng',
  'www.stoqwise.com.ng',
]);

// Matches root-relative /api or /downloads paths (excluding protocol-relative // URLs).
const RELATIVE_BACKEND_PATH_RE = /^\/(api|downloads)(\/|\?|$)/;

function normalizeOrigin(raw?: string | null): string {
  if (!raw) return '';
  const trimmed = raw.trim().replace(/\/+$/, '');
  if (!trimmed) return '';
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return '';
    return `${parsed.protocol}//${parsed.host}`;
  } catch {
    return '';
  }
}

function isStaticFrontendHost(hostname: string): boolean {
  const clean = hostname.trim().toLowerCase();
  return STATIC_FRONTEND_HOSTNAMES.has(clean) || clean.endsWith('.github.io');
}

function resolveApiBaseUrl(): string {
  const envBase =
    typeof import.meta !== 'undefined'
      ? (import.meta.env?.VITE_API_BASE_URL as string | undefined)
      : undefined;
  const configured = normalizeOrigin(envBase);
  const currentOrigin =
    typeof window !== 'undefined' ? normalizeOrigin(window.location.origin) : '';
  const currentHost =
    typeof window !== 'undefined' ? window.location.hostname.toLowerCase() : '';

  if (configured) {
    // Use same-origin relative URLs when already served directly from the backend host.
    if (currentOrigin && configured === currentOrigin) return '';
    return configured;
  }

  // Fallback for static GitHub Pages / custom-domain builds created without VITE_API_BASE_URL.
  if (currentHost && isStaticFrontendHost(currentHost)) {
    return DEFAULT_LIVE_API_BASE_URL;
  }

  // Default to same-origin in local development, preview, and direct backend hosting.
  return '';
}

export const API_BASE_URL: string = resolveApiBaseUrl();

export function getBackendOrigin(): string {
  if (API_BASE_URL) return API_BASE_URL;
  if (typeof window !== 'undefined') return window.location.origin;
  return DEFAULT_LIVE_API_BASE_URL;
}

export function apiUrl(pathOrUrl: string): string {
  if (!pathOrUrl) return pathOrUrl;
  const trimmed = pathOrUrl.trim();
  if (RELATIVE_BACKEND_PATH_RE.test(trimmed)) {
    return API_BASE_URL ? `${API_BASE_URL}${trimmed}` : trimmed;
  }
  return trimmed;
}

export function safeApiHref(pathOrUrl?: string | null): string {
  if (!pathOrUrl) return '';
  const resolved = apiUrl(pathOrUrl);
  if (!resolved || resolved.startsWith('//')) return '';
  if (resolved.startsWith('/')) return resolved;
  try {
    const parsed = new URL(resolved);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      return parsed.toString();
    }
    return '';
  } catch {
    return '';
  }
}

let interceptorInstalled = false;

export function installApiBaseUrlInterceptor(): void {
  if (interceptorInstalled || typeof window === 'undefined' || !API_BASE_URL) return;
  interceptorInstalled = true;

  const originalFetch = window.fetch.bind(window);
  window.fetch = (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    if (typeof input === 'string') {
      return originalFetch(apiUrl(input), init);
    }
    if (input instanceof URL) {
      if (
        input.origin === window.location.origin &&
        RELATIVE_BACKEND_PATH_RE.test(input.pathname)
      ) {
        return originalFetch(
          new URL(apiUrl(`${input.pathname}${input.search}${input.hash}`)),
          init
        );
      }
      return originalFetch(input, init);
    }
    if (input instanceof Request) {
      try {
        const parsed = new URL(input.url);
        if (
          parsed.origin === window.location.origin &&
          RELATIVE_BACKEND_PATH_RE.test(parsed.pathname)
        ) {
          const rewritten = apiUrl(`${parsed.pathname}${parsed.search}${parsed.hash}`);
          return originalFetch(new Request(rewritten, input), init);
        }
      } catch {
        // Leave unparseable Request URLs unchanged.
      }
    }
    return originalFetch(input, init);
  };

  const originalXhrOpen = XMLHttpRequest.prototype.open;
  XMLHttpRequest.prototype.open = function patchedXhrOpen(
    this: XMLHttpRequest,
    method: string,
    url: string | URL,
    async?: boolean,
    username?: string | null,
    password?: string | null
  ): void {
    let nextUrl: string | URL = url;
    if (typeof url === 'string') {
      nextUrl = apiUrl(url);
    } else if (
      url instanceof URL &&
      url.origin === window.location.origin &&
      RELATIVE_BACKEND_PATH_RE.test(url.pathname)
    ) {
      nextUrl = new URL(apiUrl(`${url.pathname}${url.search}${url.hash}`));
    }
    return originalXhrOpen.call(
      this,
      method,
      nextUrl,
      async ?? true,
      username ?? null,
      password ?? null
    );
  } as typeof XMLHttpRequest.prototype.open;
}

installApiBaseUrlInterceptor();
