// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import MainLayout from './MainLayout';

vi.mock('./NotificacionesBell', () => ({ default: () => null }));
vi.mock('../features/auth/AuthContext', () => ({
  useAuth: () => ({ user: { name: 'Administradora', role: 'admin' }, logout: vi.fn() }),
}));

const RutaActual = () => {
  const location = useLocation();
  return <p>{location.search}</p>;
};

afterEach(() => cleanup());

it('separa Administración y Configuración en el menú lateral', () => {
  render(
    <MemoryRouter initialEntries={['/configuracion']}>
      <Routes>
        <Route element={<MainLayout />}>
          <Route path="/configuracion" element={<RutaActual />} />
        </Route>
      </Routes>
    </MemoryRouter>,
  );

  const configuracion = screen.getByRole('button', { name: 'Configuración' });
  const administracion = screen.getByRole('button', { name: 'Administración' });
  const reportes = screen.getByRole('link', { name: 'Reportes' });
  const menu = screen.getByRole('navigation');
  expect(reportes.parentElement).toBe(menu);
  expect(menu.children[2]).toBe(reportes);
  expect(reportes.getAttribute('href')).toBe('/actas');
  expect(configuracion.getAttribute('aria-expanded')).toBe('true');
  expect(administracion.getAttribute('aria-expanded')).toBe('false');
  fireEvent.click(administracion);
  expect(administracion.getAttribute('aria-expanded')).toBe('true');
  expect(configuracion.getAttribute('aria-expanded')).toBe('false');
  expect(screen.getByRole('link', { name: 'Usuarios' })).toBeTruthy();
  expect(screen.getByRole('link', { name: 'Datos de la compañía' }).getAttribute('href')).toBe('/administracion/empresa');
  expect(screen.getByRole('link', { name: 'Auditoría' })).toBeTruthy();
  fireEvent.click(configuracion);
  expect(screen.queryByRole('link', { name: 'Usuarios' })).toBeNull();
  expect(screen.queryByRole('link', { name: 'Datos de la compañía' })).toBeNull();
  fireEvent.click(screen.getByRole('link', { name: 'Notificaciones' }));
  expect(screen.getByText('?seccion=notificaciones')).toBeTruthy();
});
