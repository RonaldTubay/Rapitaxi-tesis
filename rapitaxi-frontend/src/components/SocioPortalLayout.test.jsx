// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import SocioPortalLayout from './SocioPortalLayout';

vi.mock('../features/auth/AuthContext', () => ({
  useAuth: () => ({ user: { name: 'Socio de prueba' }, logout: vi.fn() }),
}));
vi.mock('../lib/apiClient', () => ({
  apiClient: { get: vi.fn(async () => ({ unidades: [] })) },
}));

const montar = () => render(
  <MemoryRouter initialEntries={['/portal/perfil']}>
    <Routes>
      <Route path="/portal" element={<SocioPortalLayout />}>
        <Route path="perfil" element={<p>Perfil</p>} />
      </Route>
    </Routes>
  </MemoryRouter>,
);

afterEach(() => {
  cleanup();
  localStorage.clear();
  document.documentElement.classList.remove('dark');
});

it('conserva el modo oscuro del socio al volver a abrir el portal', () => {
  montar();
  fireEvent.click(screen.getByRole('button', { name: 'Cambiar a modo oscuro' }));

  expect(localStorage.getItem('rapitaxi_theme')).toBe('dark');
  expect(document.documentElement.classList.contains('dark')).toBe(true);

  cleanup();
  montar();
  expect(screen.getByRole('button', { name: 'Cambiar a modo claro' })).toBeTruthy();

  fireEvent.click(screen.getByRole('button', { name: 'Cambiar a modo claro' }));
  expect(localStorage.getItem('rapitaxi_theme')).toBe('light');
  expect(document.documentElement.classList.contains('dark')).toBe(false);
});
