import {
  type ApiErrorCode,
  apiErrorCodeSchema,
  apiErrorSchema,
  parseRefusal,
  type RefusalCode,
  type RefusalOf,
} from '@family/shared';
import { readWritingUserId } from '../app/acting-user';

const BASE_PATH = '/api';

/** Минимумът от Zod schema, който клиентът ползва; държи web без директна зависимост от zod. */
export interface Schema<T> {
  parse(input: unknown): T;
}

/**
 * Кодове на самия клиент, когато отговорът не е по договора на api: `http_error` — грешка, чието тяло
 * не е по `apiErrorSchema` (напр. 502 от proxy-то); `invalid_response` — 2xx с тяло извън schema-та на route-а;
 * `session_expired` — пренасочване вместо отговор: Cloudflare Access праща изтеклата сесия към входа си.
 */
type ClientErrorCode = 'http_error' | 'invalid_response' | 'session_expired';

/** Грешка от api по `apiErrorSchema` в shared (`{ error: <code>, message }`) или от самия клиент. */
export class ApiError extends Error {
  readonly status: number;
  readonly code: ApiErrorCode | ClientErrorCode;
  /** Суровото тяло на отговора, за грешки с повече от `{ error, message }` (напр. 409 с `ingredient`). */
  readonly body: unknown;

  constructor(
    status: number,
    code: ApiErrorCode | ClientErrorCode,
    message: string,
    body?: unknown,
  ) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.body = body;
  }

  /**
   * 401 или пренасочване: Cloudflare Access сесията е изтекла и трябва нов вход (`loginHref` в lib/login.ts). 403 не
   * е: входът е валиден, но действието или имейлът не е позволен, и нов вход не го променя.
   */
  isSessionExpired(): boolean {
    return this.status === 401 || this.code === 'session_expired';
  }

  /** Избраният на устройството потребител вече не съществува в api (напр. изтрит). */
  isUnknownActingUser(): boolean {
    return this.code === apiErrorCodeSchema.enum.unknown_acting_user;
  }

  /** 5xx: сървърът или пътят до него не успя и същата заявка може да мине след малко; 4xx няма да мине. */
  isServerError(): boolean {
    return this.status >= 500;
  }
}

/**
 * Отказът с под-код `code` (`refusalSchemas` в shared, напр. `no_plan` с 404 или `not_enough_recipes` с 409) с
 * детайлите му, или `null` за всяка друга грешка, включително същия статус без този под-код.
 */
export function refusalOf<C extends RefusalCode>(
  error: unknown,
  code: C,
): RefusalOf<C> | null {
  return error instanceof ApiError ? parseRefusal(code, error.body) : null;
}

/**
 * Няма връзка с api-то: fetch е паднал без отговор или отговорът е 5xx. Същата заявка може да мине след малко;
 * 4xx или изтекла сесия — не, без промяна.
 */
export function isConnectionError(error: unknown): boolean {
  return !(error instanceof ApiError) || error.isServerError();
}

/** Headers of a request with a JSON body. */
export const JSON_HEADERS = { 'Content-Type': 'application/json' };

export async function apiFetch<T>(
  path: string,
  schema: Schema<T>,
  init: RequestInit = {},
): Promise<T> {
  const headers = new Headers(init.headers);
  headers.set('Accept', 'application/json');
  // Само телефонът и браузърът имат действащ потребител; на kiosk/TV останал запис не се праща.
  // Изрично подаден (напр. отметка от опашката, направена от друг) има предимство.
  const actingUserId = readWritingUserId();
  if (actingUserId && !headers.has('X-Acting-User')) {
    headers.set('X-Acting-User', actingUserId);
  }

  const url = new URL(`${BASE_PATH}${path}`, window.location.href);
  // Без `manual` браузърът следва пренасочването на Access към друг origin и fetch пада с TypeError,
  // което изглежда като липса на връзка.
  const response = await fetch(url, { ...init, headers, redirect: 'manual' });
  if (isRedirect(response)) {
    throw new ApiError(response.status, 'session_expired', 'Сесията изтече');
  }
  if (!response.ok) {
    throw await toApiError(response);
  }
  const body: unknown = await response.json().catch(() => undefined);
  try {
    return schema.parse(body);
  } catch {
    throw new ApiError(
      response.status,
      'invalid_response',
      'Неочакван отговор от сървъра',
    );
  }
}

/** Снимка от api-то като готов отговор, за кеша на устройството; отказ и изтекла сесия са `ApiError`, както при `apiFetch`. */
export async function apiFetchImage(
  path: string,
  signal?: AbortSignal,
): Promise<Response> {
  const url = new URL(path, window.location.href);
  const response = await fetch(url, { redirect: 'manual', signal });
  if (isRedirect(response)) {
    throw new ApiError(response.status, 'session_expired', 'Сесията изтече');
  }
  if (!response.ok) {
    throw await toApiError(response);
  }
  return response;
}

/** Браузърът дава `opaqueredirect` (status 0); Node и тестовете — самия 3xx. */
function isRedirect(response: Response): boolean {
  return (
    response.type === 'opaqueredirect' ||
    (response.status >= 300 && response.status < 400)
  );
}

async function toApiError(response: Response): Promise<ApiError> {
  const raw: unknown = await response.json().catch(() => undefined);
  const body = apiErrorSchema.safeParse(raw);
  if (body.success) {
    return new ApiError(
      response.status,
      body.data.error,
      body.data.message,
      raw,
    );
  }
  return new ApiError(
    response.status,
    'http_error',
    `Сървърът отговори с грешка ${response.status}`,
    raw,
  );
}
