// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { apiClient, setAuthToken } from './apiClient';

afterEach(() => {
  localStorage.clear();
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
