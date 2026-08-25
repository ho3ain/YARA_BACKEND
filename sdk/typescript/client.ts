/**
 * Salamat API SDK — HTTP Client (Phase 4D / P4-SDK-01).
 *
 * Lightweight fetch wrapper for the Salamat API. The React Native
 * frontend uses this client + the types from `types.ts` to make
 * type-safe API calls.
 *
 * Usage:
 *   import { createClient } from '@salamat/sdk';
 *   const client = createClient({ baseUrl: 'https://api.example.com' });
 *   const routines = await client.routines.list();
 *
 * The client handles:
 *   - Authorization header (Bearer JWT)
 *   - Idempotency-Key header (per-request)
 *   - X-Request-Id header (per-request)
 *   - Standard error response parsing
 *   - Automatic token refresh on 401
 */

import type { ErrorResponse, LoginResponse } from './types';

// =====================================================================
// Configuration
// =====================================================================

export interface ClientConfig {
  baseUrl: string;
  /**
   * Called to obtain the current access token. Should return a string
   * or null if not authenticated. The client uses this on every request.
   */
  getAccessToken?: () => string | null | Promise<string | null>;
  /**
   * Called when a 401 is received. Should return a new access token
   * (via refresh flow) or null if refresh failed. The client retries
   * the original request once after a successful refresh.
   */
  refreshAccessToken?: () => Promise<string | null>;
  /**
   * Default fetch options (timeout, headers, etc).
   */
  defaultFetchOptions?: RequestInit;
  /**
   * Default request timeout in ms (default: 30000).
   */
  timeoutMs?: number;
}

export interface RequestOptions {
  method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  path: string;
  body?: unknown;
  query?: Record<string, string | number | boolean | undefined | null>;
  /**
   * Override the Authorization header for this request.
   */
  accessToken?: string;
  /**
   * Idempotency-Key header. If not provided, the client generates
   * a random UUID for non-GET requests.
   */
  idempotencyKey?: string;
  /**
   * X-Request-Id header. If not provided, the client generates a
   * random UUID.
   */
  requestId?: string;
  /**
   * Skip auto-retry on 401 (default: false, i.e. retry once).
   */
  skipAuthRefresh?: boolean;
  /**
   * Additional fetch options.
   */
  fetchOptions?: RequestInit;
}

// =====================================================================
// Client
// =====================================================================

export class SalamatClient {
  constructor(private config: ClientConfig) {}

  /**
   * Make a request and return the parsed JSON response.
   * Throws `SalamatError` on non-2xx responses.
   */
  async request<T>(options: RequestOptions): Promise<T> {
    const url = this.buildUrl(options.path, options.query);

    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      'X-Request-Id': options.requestId ?? this.generateUuid(),
      ...((options.fetchOptions?.headers as Record<string, string>) ?? {}),
    };

    // Authorization
    if (options.accessToken) {
      headers['Authorization'] = `Bearer ${options.accessToken}`;
    } else if (this.config.getAccessToken) {
      const token = await this.config.getAccessToken();
      if (token) headers['Authorization'] = `Bearer ${token}`;
    }

    // Idempotency-Key (only for non-GET)
    if (options.method !== 'GET') {
      headers['Idempotency-Key'] =
        options.idempotencyKey ?? this.generateUuid();
    }

    const fetchInit: RequestInit = {
      method: options.method,
      headers,
      body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
      ...(this.config.defaultFetchOptions ?? {}),
      ...(options.fetchOptions ?? {}),
    };

    const response = await this.fetchWithTimeout(url, fetchInit);

    // Auto-refresh on 401
    if (
      response.status === 401 &&
      !options.skipAuthRefresh &&
      this.config.refreshAccessToken
    ) {
      const newToken = await this.config.refreshAccessToken();
      if (newToken) {
        // Retry once with new token
        return this.request({
          ...options,
          accessToken: newToken,
          skipAuthRefresh: true, // avoid infinite loop
        });
      }
    }

    if (!response.ok) {
      const errorBody = await this.parseErrorBody(response);
      throw new SalamatError(errorBody, response);
    }

    if (response.status === 204) {
      return undefined as T;
    }

    return (await response.json()) as T;
  }

  // =====================================================================
  // Convenience methods
  // =====================================================================

  get<T>(path: string, query?: RequestOptions['query'], options?: Partial<RequestOptions>) {
    return this.request<T>({ method: 'GET', path, query, ...options });
  }

  post<T>(path: string, body?: unknown, options?: Partial<RequestOptions>) {
    return this.request<T>({ method: 'POST', path, body, ...options });
  }

  put<T>(path: string, body?: unknown, options?: Partial<RequestOptions>) {
    return this.request<T>({ method: 'PUT', path, body, ...options });
  }

  patch<T>(path: string, body?: unknown, options?: Partial<RequestOptions>) {
    return this.request<T>({ method: 'PATCH', path, body, ...options });
  }

  delete<T>(path: string, options?: Partial<RequestOptions>) {
    return this.request<T>({ method: 'DELETE', path, ...options });
  }

  // =====================================================================
  // Helpers
  // =====================================================================

  private buildUrl(
    path: string,
    query?: Record<string, string | number | boolean | undefined | null>,
  ): string {
    const base = this.config.baseUrl.replace(/\/$/, '');
    const fullPath = path.startsWith('/') ? path : `/${path}`;
    let url = `${base}${fullPath}`;

    if (query) {
      const params = new URLSearchParams();
      for (const [k, v] of Object.entries(query)) {
        if (v !== undefined && v !== null) {
          params.set(k, String(v));
        }
      }
      const qs = params.toString();
      if (qs) url += `?${qs}`;
    }
    return url;
  }

  private generateUuid(): string {
    // Simple UUID v4 (sufficient for Idempotency-Key / X-Request-Id)
    return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
      const r = (Math.random() * 16) | 0;
      const v = c === 'x' ? r : (r & 0x3) | 0x8;
      return v.toString(16);
    });
  }

  private async fetchWithTimeout(url: string, init: RequestInit): Promise<Response> {
    const timeoutMs = this.config.timeoutMs ?? 30000;
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), timeoutMs);

    try {
      const response = await fetch(url, {
        ...init,
        signal: controller.signal,
      });
      return response;
    } finally {
      clearTimeout(timeoutId);
    }
  }

  private async parseErrorBody(response: Response): Promise<ErrorResponse> {
    try {
      const body = await response.json();
      // Ensure required fields exist
      return {
        code: body.code ?? 'INTERNAL_ERROR',
        message: body.message ?? 'Unknown error',
        status: body.status ?? response.status,
        correlation_id: body.correlation_id ?? '00000000-0000-0000-0000-000000000000',
        path: body.path ?? '',
        timestamp: body.timestamp ?? new Date().toISOString(),
        details: body.details,
      };
    } catch {
      // Response body was not JSON
      return {
        code: 'INTERNAL_ERROR',
        message: `HTTP ${response.status}: ${response.statusText}`,
        status: response.status,
        correlation_id: '00000000-0000-0000-0000-000000000000',
        path: response.url,
        timestamp: new Date().toISOString(),
      };
    }
  }
}

// =====================================================================
// Error class
// =====================================================================

export class SalamatError extends Error {
  readonly body: ErrorResponse;
  readonly response: Response;

  constructor(body: ErrorResponse, response: Response) {
    super(`[${body.status}] ${body.code}: ${body.message}`);
    this.name = 'SalamatError';
    this.body = body;
    this.response = response;
  }

  /** Whether this is a validation error (400 + details.validation_errors). */
  isValidationError(): boolean {
    return this.body.status === 400 && !!this.body.details?.validation_errors;
  }

  /** Validation error messages (empty array if not a validation error). */
  validationErrors(): string[] {
    return this.body.details?.validation_errors ?? [];
  }

  /** Whether the user is not authenticated (401). */
  isUnauthorized(): boolean {
    return this.body.status === 401;
  }

  /** Whether the user is not allowed (403). */
  isForbidden(): boolean {
    return this.body.status === 403;
  }

  /** Whether the resource was not found (404). */
  isNotFound(): boolean {
    return this.body.status === 404;
  }

  /** Whether there was a state conflict (409). */
  isConflict(): boolean {
    return this.body.status === 409;
  }

  /** Whether rate-limited (429). */
  isRateLimited(): boolean {
    return this.body.status === 429;
  }

  /** Whether this is a server error (5xx). */
  isServerError(): boolean {
    return this.body.status >= 500;
  }

  /** Correlation ID for support tickets. */
  correlationId(): string {
    return this.body.correlation_id;
  }
}

// =====================================================================
// Factory
// =====================================================================

export function createClient(config: ClientConfig): SalamatClient {
  return new SalamatClient(config);
}
