// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { apiClient, clearAuthToken, setAuthToken } from './apiClient';

const originalFetch = globalThis.fetch;
const jsonResponse = (data, status = 200) => ({
  ok: status >= 200 && status < 300,
  status,
  headers: new Headers({ 'content-type': 'application/json' }),
  json: async () => data,
});

afterEach(() => {
  clearAuthToken();
  localStorage.clear();
  globalThis.fetch = originalFetch;
  vi.restoreAllMocks();
});

it('envía el token y el cuerpo JSON en una petición autenticada', async () => {
  setAuthToken('token-de-prueba');
  globalThis.fetch = vi.fn(async () => ({
    ok: true, headers: new Headers({ 'content-type': 'application/json' }),
    json: async () => ({ id: 1 }),
  }));

  await expect(apiClient.post('/vehiculos', { placa: 'MBC-4650' })).resolves.toEqual({ id: 1 });
  expect(fetch).toHaveBeenCalledWith(expect.stringContaining('/vehiculos'), expect.objectContaining({
    method: 'POST', body: '{"placa":"MBC-4650"}',
    headers: expect.objectContaining({ Authorization: 'Bearer token-de-prueba' }),
  }));
});

it('envía FormData sin Content-Type manual para que el navegador agregue el boundary', async () => {
  globalThis.fetch = vi.fn(async () => ({
    ok: true, headers: new Headers({ 'content-type': 'application/json' }),
    json: async () => ({ ok: true }),
  }));
  const datos = new FormData();
  datos.append('fecha_traspaso', '2026-11-18');
  datos.append('archivo_acta', new File(['acta'], 'acta.pdf', { type: 'application/pdf' }));

  await apiClient.post('/vehiculos/1/traspasos', datos);
  const opciones = fetch.mock.calls[0][1];
  expect(opciones.body).toBe(datos);
  expect(opciones.headers['Content-Type']).toBeUndefined();
});

it('elimina el token al recibir 401 y conserva el mensaje de la API', async () => {
  setAuthToken('token-caducado');
  globalThis.fetch = vi.fn(async () => ({
    ok: false, status: 401, headers: new Headers({ 'content-type': 'application/json' }),
    json: async () => ({ message: 'Sesión caducada' }),
  }));

  await expect(apiClient.get('/vehiculos')).rejects.toMatchObject({ status: 401, message: 'Sesión caducada' });
  expect(localStorage.getItem('auth_token')).toBeNull();
});

it('reutiliza solo GET solicitados con caché hasta que vence su plazo', async () => {
  let now = 1000;
  vi.spyOn(Date, 'now').mockImplementation(() => now);
  globalThis.fetch = vi.fn()
    .mockResolvedValueOnce(jsonResponse({ total: 1 }))
    .mockResolvedValueOnce(jsonResponse({ total: 2 }));

  await expect(apiClient.get('/socios?page=1', { cacheMs: 1000 })).resolves.toEqual({ total: 1 });
  await expect(apiClient.get('/socios?page=1', { cacheMs: 1000 })).resolves.toEqual({ total: 1 });
  expect(fetch).toHaveBeenCalledTimes(1);

  now = 2000;
  await expect(apiClient.get('/socios?page=1', { cacheMs: 1000 })).resolves.toEqual({ total: 2 });
  expect(fetch).toHaveBeenCalledTimes(2);
});

it('comparte GET simultáneos e invalida respuestas guardadas tras una mutación', async () => {
  let resolver;
  const pendiente = new Promise((resolve) => { resolver = resolve; });
  globalThis.fetch = vi.fn()
    .mockReturnValueOnce(pendiente)
    .mockResolvedValueOnce(jsonResponse({ ok: true }))
    .mockResolvedValueOnce(jsonResponse({ total: 2 }));

  const primera = apiClient.get('/socios?page=1', { cacheMs: 30_000 });
  const segunda = apiClient.get('/socios?page=1', { cacheMs: 30_000 });
  expect(fetch).toHaveBeenCalledTimes(1);
  resolver(jsonResponse({ total: 1 }));
  await expect(Promise.all([primera, segunda])).resolves.toEqual([{ total: 1 }, { total: 1 }]);

  await apiClient.put('/socios/7', { nombre: 'Ana' });
  await expect(apiClient.get('/socios?page=1', { cacheMs: 30_000 })).resolves.toEqual({ total: 2 });
  expect(fetch).toHaveBeenCalledTimes(3);
});

it('no repone una respuesta vieja si una mutación termina mientras el GET sigue pendiente', async () => {
  let resolver;
  const pendiente = new Promise((resolve) => { resolver = resolve; });
  globalThis.fetch = vi.fn()
    .mockReturnValueOnce(pendiente)
    .mockResolvedValueOnce(jsonResponse({ ok: true }))
    .mockResolvedValueOnce(jsonResponse({ total: 2 }));

  const primera = apiClient.get('/socios?page=1', { cacheMs: 30_000 });
  await apiClient.post('/socios', { nombre: 'Ana' });
  resolver(jsonResponse({ total: 1 }));
  await primera;

  await expect(apiClient.get('/socios?page=1', { cacheMs: 30_000 })).resolves.toEqual({ total: 2 });
  expect(fetch).toHaveBeenCalledTimes(3);
});

it('no comparte datos entre sesiones aunque se cambie el token fuera del cliente', async () => {
  setAuthToken('token-uno');
  globalThis.fetch = vi.fn()
    .mockResolvedValueOnce(jsonResponse({ socio: 'Ana' }))
    .mockResolvedValueOnce(jsonResponse({ socio: 'Luis' }));

  await expect(apiClient.get('/mi-perfil', { cacheMs: 30_000 })).resolves.toEqual({ socio: 'Ana' });
  localStorage.setItem('auth_token', 'token-dos');
  await expect(apiClient.get('/mi-perfil', { cacheMs: 30_000 })).resolves.toEqual({ socio: 'Luis' });
  expect(fetch).toHaveBeenCalledTimes(2);
});

it('no guarda errores 401 en caché y quita el token anterior', async () => {
  setAuthToken('token-caducado');
  globalThis.fetch = vi.fn()
    .mockResolvedValueOnce(jsonResponse({ message: 'Sesión caducada' }, 401))
    .mockResolvedValueOnce(jsonResponse({ total: 1 }));

  await expect(apiClient.get('/socios', { cacheMs: 30_000 })).rejects.toMatchObject({ status: 401 });
  expect(localStorage.getItem('auth_token')).toBeNull();
  setAuthToken('token-nuevo');
  await expect(apiClient.get('/socios', { cacheMs: 30_000 })).resolves.toEqual({ total: 1 });
  expect(fetch).toHaveBeenCalledTimes(2);
});

it('conserva el cuerpo de DELETE al invalidar la caché', async () => {
  globalThis.fetch = vi.fn().mockResolvedValue(jsonResponse({ ok: true }));

  await apiClient.delete('/socios/7', { body: { motivo_baja: 'Solicitud del socio' } });

  expect(fetch).toHaveBeenCalledWith(expect.stringContaining('/socios/7'), expect.objectContaining({
    method: 'DELETE',
    body: JSON.stringify({ motivo_baja: 'Solicitud del socio' }),
  }));
});
