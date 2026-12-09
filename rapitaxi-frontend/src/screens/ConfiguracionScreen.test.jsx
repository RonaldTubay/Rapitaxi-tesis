// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import ConfiguracionScreen from './ConfiguracionScreen';

vi.mock('../hooks/useEmpresa', () => ({
  obtenerEmpresa: vi.fn(async () => ({ razon_social: 'RapitaxisMontecristi S.A.' })),
  recordarEmpresa: vi.fn(),
}));
vi.mock('../lib/apiClient', () => ({
  apiClient: {
    get: vi.fn(async () => [{ id: 1, tipo_mantenimiento: 'Frenos', meses_frecuencia: 6, dias_anticipacion: 15 }]),
  },
  ApiError: class ApiError extends Error {},
}));
vi.mock('../utils/feedback', () => ({
  areToastsEnabled: () => true,
  setToastsEnabled: vi.fn(),
  showSuccessToast: vi.fn(),
  showErrorToast: vi.fn(),
}));

afterEach(() => cleanup());

it('muestra una opción de Configuración a la vez y conserva cambios al alternar', async () => {
  render(<MemoryRouter><ConfiguracionScreen /></MemoryRouter>);
  const avisos = screen.getByRole('button', { name: /Notificaciones emergentes/ });
  const frecuencias = screen.getByRole('button', { name: /Frecuencia de mantenimientos/ });

  expect(avisos.getAttribute('aria-expanded')).toBe('true');
  expect(screen.getByRole('checkbox')).toBeTruthy();

  fireEvent.click(frecuencias);
  await waitFor(() => expect(screen.getByText('Frenos')).toBeTruthy());
  fireEvent.change(screen.getByDisplayValue('6'), { target: { value: '8' } });
  expect(screen.queryByRole('checkbox')).toBeNull();

  fireEvent.click(avisos);
  expect(screen.queryByDisplayValue('8')).toBeNull();
  fireEvent.click(frecuencias);
  expect(screen.getByDisplayValue('8')).toBeTruthy();
});

it('abre directamente el apartado elegido desde el menú', async () => {
  render(<MemoryRouter initialEntries={['/configuracion?seccion=frecuencias']}><ConfiguracionScreen /></MemoryRouter>);
  expect(screen.queryByRole('button', { name: /Datos de la compañía/ })).toBeNull();
  expect(screen.getByRole('button', { name: /Frecuencia de mantenimientos/ }).getAttribute('aria-expanded')).toBe('true');
  await waitFor(() => expect(screen.getByText('Frenos')).toBeTruthy());
});

it('muestra los datos de la compañía solo en Administración', async () => {
  render(<MemoryRouter initialEntries={['/administracion/empresa']}><ConfiguracionScreen soloEmpresa /></MemoryRouter>);
  expect(await screen.findByDisplayValue('RapitaxisMontecristi S.A.')).toBeTruthy();
  expect(screen.queryByRole('button', { name: /Notificaciones emergentes/ })).toBeNull();
  expect(screen.queryByRole('button', { name: /Frecuencia de mantenimientos/ })).toBeNull();
});
