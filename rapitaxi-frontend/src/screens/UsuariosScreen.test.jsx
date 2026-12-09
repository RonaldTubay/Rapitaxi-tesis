// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import UsuariosScreen from './UsuariosScreen';
import { apiClient } from '../lib/apiClient';
import { confirmDialog } from '../utils/confirmDialog';

const logout = vi.fn(async () => {});
vi.mock('../features/auth/AuthContext', () => ({
  useAuth: () => ({ user: { id: 1, role: 'admin' }, logout }),
}));
vi.mock('../lib/apiClient', () => ({
  ApiError: class ApiError extends Error {},
  apiClient: {
    get: vi.fn(async (path) => path === '/usuarios/candidatos-administrador'
      ? [{ id: 2, name: 'Nueva secretaria', email: 'nueva@rapitaxi.test' }]
      : { data: [
        { id: 1, name: 'secretaria', email: 'secretaria@rapitaxi.test', role: 'admin', is_active: true, created_at: '2026-11-01' },
        { id: 2, name: 'Nueva secretaria', email: 'nueva@rapitaxi.test', role: 'operador', is_active: true, created_at: '2026-11-01' },
      ], total: 2, current_page: 1, last_page: 1, per_page: 25 }),
    put: vi.fn(async () => ({})),
    post: vi.fn(async () => ({ usuario: { id: 3, name: 'Otra Secretaria', email: 'otra@rapitaxi.test', role: 'operador', is_active: true, created_at: '2026-11-27' } })),
  },
}));
vi.mock('../utils/confirmDialog', () => ({ confirmDialog: vi.fn(async () => true) }));
vi.mock('../utils/feedback', () => ({ showErrorToast: vi.fn(), showSuccessToast: vi.fn() }));

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

it('muestra los dos roles y permite elegir sucesor al editar al admin', async () => {
  const { container } = render(<UsuariosScreen />);
  const fila = (await screen.findByText('secretaria@rapitaxi.test')).closest('tr');
  fireEvent.click(within(fila).getByTitle('Editar'));

  const rol = container.querySelector('select[name="role"]');
  expect(rol.disabled).toBe(false);
  expect([...rol.options].map((option) => option.textContent)).toEqual(['Administrador', 'Secretario/a']);

  fireEvent.change(rol, { target: { value: 'operador' } });
  await screen.findByRole('option', { name: 'Nueva secretaria (nueva@rapitaxi.test)' });
  fireEvent.change(screen.getByLabelText('Quién será el nuevo administrador'), { target: { value: '2' } });
  fireEvent.click(screen.getByRole('button', { name: 'Confirmar cambio de rol' }));

  await waitFor(() => expect(apiClient.put).toHaveBeenCalledWith('/usuarios/2/administrador', {}));
  expect(confirmDialog).toHaveBeenCalled();
  await waitFor(() => expect(logout).toHaveBeenCalled());
});

it('ofrece crear primero un Secretario/a cuando aún no hay sucesor', async () => {
  apiClient.get.mockImplementation(async (path) => path === '/usuarios/candidatos-administrador'
    ? []
    : { data: [
      { id: 1, name: 'secretaria', email: 'secretaria@rapitaxi.test', role: 'admin', is_active: true, created_at: '2026-11-01' },
    ], total: 1, current_page: 1, last_page: 1, per_page: 25 });

  const { container } = render(<UsuariosScreen />);
  const fila = (await screen.findByText('secretaria@rapitaxi.test')).closest('tr');
  fireEvent.click(within(fila).getByTitle('Editar'));
  fireEvent.change(container.querySelector('select[name="role"]'), { target: { value: 'operador' } });

  fireEvent.click(await screen.findByRole('button', { name: 'Crear Secretario/a' }));
  expect(screen.getByRole('heading', { name: 'Nuevo Usuario' })).toBeTruthy();
  expect(screen.getByText('La nueva cuenta tendrá acceso de Secretario/a. Solo puede existir un administrador.')).toBeTruthy();
  expect(container.querySelector('select[name="role"]')).toBeNull();

  fireEvent.change(container.querySelector('input[name="name"]'), { target: { value: 'Otra Secretaria' } });
  fireEvent.change(container.querySelector('input[name="email"]'), { target: { value: 'otra@rapitaxi.test' } });
  fireEvent.change(container.querySelector('input[name="password"]'), { target: { value: 'ClaveSegura123' } });
  fireEvent.click(screen.getByRole('button', { name: 'Crear Secretario/a' }));

  await waitFor(() => expect(apiClient.post).toHaveBeenCalledWith('/usuarios', {
    name: 'Otra Secretaria', email: 'otra@rapitaxi.test', password: 'ClaveSegura123', role: 'operador',
  }));
  expect(apiClient.put).not.toHaveBeenCalled();
});
