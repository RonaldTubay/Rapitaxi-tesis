import { API_URL } from '../apiConfig';

const AUTH_TOKEN_KEY = 'auth_token';
const MAX_CACHE_ENTRIES = 100;
const getCache = new Map();
const inFlightGets = new Map();
let cacheVersion = 0;
let cacheToken;

const cloneJson = (data) => (data == null ? data : structuredClone(data));

const invalidateCache = () => {
  cacheVersion += 1;
  getCache.clear();
  inFlightGets.clear();
};

export const getAuthToken = () => localStorage.getItem(AUTH_TOKEN_KEY);
export const setAuthToken = (token) => {
  invalidateCache();
  localStorage.setItem(AUTH_TOKEN_KEY, token);
  cacheToken = token;
};
export const clearAuthToken = () => {
  invalidateCache();
  localStorage.removeItem(AUTH_TOKEN_KEY);
  cacheToken = null;
};

class ApiError extends Error {
  constructor(message, { status, data } = {}) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.data = data;
  }
}

/**
 * Wrapper unico sobre fetch para toda la app: arma la URL, agrega headers
 * (incluido el token si existe), parsea JSON y normaliza los errores.
 * Cualquier cambio futuro al manejo de auth/errores se hace aqui una sola vez.
 */
const request = async (path, { method = 'GET', body, headers, unauthenticatedOn401 = true } = {}) => {
  const token = getAuthToken();
  const isFormData = body instanceof FormData;

  const response = await fetch(`${API_URL}${path}`, {
    method,
    headers: {
      Accept: 'application/json',
      ...(body && !isFormData ? { 'Content-Type': 'application/json' } : {}),
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...headers,
    },
    body: body ? (isFormData ? body : JSON.stringify(body)) : undefined,
  });

  const isJson = response.headers.get('content-type')?.includes('application/json');
  const data = isJson ? await response.json() : null;

  if (!response.ok) {
    if (response.status === 401 && unauthenticatedOn401) {
      clearAuthToken();
    }

    throw new ApiError(data?.message || 'Ocurrio un error al procesar la solicitud.', {
      status: response.status,
      data,
    });
  }

  return data;
};

const cachedGet = (path, { cacheMs = 0, ...options } = {}) => {
  // Los headers especiales o el tratamiento diferente del 401 pueden cambiar
  // el resultado sin cambiar la URL; esas peticiones no se comparten.
  if (options.headers || options.unauthenticatedOn401 === false) {
    return request(path, { ...options, method: 'GET' });
  }
  const shouldCache = Number.isFinite(cacheMs) && cacheMs > 0;

  const token = getAuthToken();
  // Tambien cubre cambios de localStorage hechos fuera de setAuthToken().
  if (cacheToken !== token) {
    invalidateCache();
    cacheToken = token;
  }

  const key = `${token ?? ''}\u0000${path}`;
  if (shouldCache) {
    const cached = getCache.get(key);
    if (cached && cached.expiresAt > Date.now()) return Promise.resolve(cloneJson(cached.data));
    if (cached) getCache.delete(key);
  }

  const pending = inFlightGets.get(key);
  if (pending) return pending.then(cloneJson);

  const version = cacheVersion;
  const promise = request(path, { ...options, method: 'GET' })
    .then((data) => {
      // Una mutacion o un cambio de sesion no debe reponer datos anteriores.
      if (shouldCache && version === cacheVersion && token === getAuthToken()) {
        if (getCache.size >= MAX_CACHE_ENTRIES) getCache.delete(getCache.keys().next().value);
        getCache.set(key, { data: cloneJson(data), expiresAt: Date.now() + cacheMs });
      }
      return data;
    })
    .finally(() => {
      if (inFlightGets.get(key) === promise) inFlightGets.delete(key);
    });
  inFlightGets.set(key, promise);
  return promise.then(cloneJson);
};

const mutate = async (path, method, body, options) => {
  const data = await request(path, { ...options, method, ...(body !== undefined ? { body } : {}) });
  invalidateCache();
  return data;
};

export const apiClient = {
  get: cachedGet,
  post: (path, body, options) => mutate(path, 'POST', body, options),
  put: (path, body, options) => mutate(path, 'PUT', body, options),
  delete: (path, options) => mutate(path, 'DELETE', undefined, options),
  invalidateCache,
};

export { ApiError };
