// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import SociosScreen from './SociosScreen';
import { apiClient } from '../lib/apiClient';

const auth = vi.hoisted(() => ({ role: 'admin' }));
vi.mock('../features/auth/AuthContext', () => ({ useAuth: () => ({ role: auth.role }) }));
vi.mock('../lib/apiClient', () => ({
  ApiError: class ApiError extends Error {},
  apiClient: { get: vi.fn(), post: vi.fn(), put: vi.fn(async () => ({})), delete: vi.fn() },
}));
vi.mock('../utils/feedback', () => ({ showErrorToast: vi.fn(), showSuccessToast: vi.fn() }));

const socio = {
  id: 7, nombre: 'Ana Torres', cedula: '1300000000', telefono: '0999999999',
  user_id: 12, cuenta_activa: true, estado_pago_actual: 'Al día', cupos: [],
};
const originalFetch = globalThis.fetch;

beforeEach(() => {
  auth.role = 'admin';
  apiClient.get.mockImplementation(async (path) => path.includes('?select=1') ? [socio] : {
    data: [socio], total: 1, current_page: 1, last_page: 1, from: 1, to: 1, per_page: 25,
  });
  globalThis.fetch = vi.fn(async () => ({
    ok: true,
    json: async () => ({ data: [socio], total: 1, current_page: 1, last_page: 1, from: 1, to: 1, per_page: 25 }),
  }));
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  globalThis.fetch = originalFetch;
});

it('el administrador restablece la contraseña de un socio y se borran los campos al cerrar', async () => {
  render(<MemoryRouter><SociosScreen /></MemoryRouter>);
  const abrir = await screen.findByRole('button', { name: 'Restablecer contraseña de Ana Torres' }, { timeout: 3000 });
  expect(apiClient.get).toHaveBeenCalledWith(expect.stringContaining('/socios?tabla=1&'), { cacheMs: 10_000 });
  fireEvent.click(abrir);

  fireEvent.change(screen.getByLabelText('Nueva contraseña'), { target: { value: 'ClaveNueva123' } });
  fireEvent.change(screen.getByLabelText('Confirmar contraseña'), { target: { value: 'OtraClave123' } });
  fireEvent.submit(screen.getByRole('button', { name: 'Guardar contraseña' }).closest('form'));
  expect(screen.getByRole('alert').textContent).toContain('Las contraseñas no coinciden.');
  expect(apiClient.put).not.toHaveBeenCalled();

  fireEvent.change(screen.getByLabelText('Confirmar contraseña'), { target: { value: 'ClaveNueva123' } });
  fireEvent.submit(screen.getByRole('button', { name: 'Guardar contraseña' }).closest('form'));
  await waitFor(() => expect(apiClient.put).toHaveBeenCalledWith('/socios/7/cuenta/contrasena', {
    password: 'ClaveNueva123', password_confirmation: 'ClaveNueva123',
  }));
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());

  fireEvent.click(abrir);
  expect(screen.getByLabelText('Nueva contraseña').value).toBe('');
  expect(screen.getByLabelText('Confirmar contraseña').value).toBe('');
});

it('el personal operador no ve la opción de restablecer contraseñas', async () => {
  auth.role = 'operador';
  render(<MemoryRouter><SociosScreen /></MemoryRouter>);
  await screen.findByText('Ana Torres');
  expect(screen.queryByRole('button', { name: 'Restablecer contraseña de Ana Torres' })).toBeNull();
});
