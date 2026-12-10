// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import VehiculosScreen from './VehiculosScreen';
import { AuthProvider } from '../features/auth/AuthContext';
import { clearAuthToken, setAuthToken } from '../lib/apiClient';

vi.mock('../utils/feedback', () => ({
  showErrorToast: vi.fn(),
  showSuccessToast: vi.fn(),
}));

const unidad = {
  id: 7, socio_id: 3, numero_vehiculo: '012-07', placa: 'MBC-4650',
  marca: 'Chevrolet', tipo_vehiculo: 'Sedán', combustible: 'Gasolina', anio_fabricacion: 2020,
  socio: { nombre: 'Ana' }, fecha_matricula: '2025-01-01',
  fecha_caducidad_matricula: '2027-01-01', fecha_resolucion_habilitacion: '2025-02-01',
  fecha_caducidad_habilitacion: '2027-02-01',
  estado_matricula: 'Vigente', estado_habilitacion: 'Vigente',
};

const respuesta = (data) => ({
  ok: true, headers: { get: () => 'application/json' }, json: async () => data,
});

beforeEach(() => {
  setAuthToken('token-de-prueba');
  globalThis.fetch = vi.fn(async (url, options) => {
    if (options?.method === 'PUT') return respuesta({ vehiculo: unidad });
    if (String(url).includes('/cupos?select=1')) return respuesta([]);
    if (String(url).includes('/socios?')) return respuesta([{ id: 3, nombre: 'Ana' }]);
    return respuesta({ data: [unidad], current_page: 1, last_page: 1, total: 1 });
  });
});

it('al elegir un socio con un solo cupo sin auto completa la unidad y lo vincula', async () => {
  let cuerpoEnviado;
  globalThis.fetch = vi.fn(async (url, options) => {
    const ruta = String(url);
    if (ruta.includes('/cupos?select=1')) return respuesta([
      { id: 11, socio_id: 3, numero: '012-65', socio: { nombre: 'Jose' }, vehiculo: null },
    ]);
    if (ruta.includes('/socios?select=1')) return respuesta([{ id: 3, nombre: 'Jose Alexander', cedula: '1314178540' }]);
    if (options?.method === 'POST' && ruta.endsWith('/vehiculos')) {
      cuerpoEnviado = JSON.parse(options.body);
      return respuesta({ vehiculo: { id: 8, ...cuerpoEnviado } });
    }
    return respuesta({ data: [], current_page: 1, last_page: 1, total: 0 });
  });

  const { container } = render(<MemoryRouter><AuthProvider><VehiculosScreen /></AuthProvider></MemoryRouter>);
  fireEvent.click(screen.getByRole('button', { name: 'Agregar Vehículo' }));
  await screen.findByRole('option', { name: /Jose Alexander/ });
  fireEvent.change(container.querySelector('select[name="socio_id"]'), { target: { value: '3' } });

  expect(screen.getByLabelText(/Cupo del socio/).value).toBe('11');
  expect(container.querySelector('input[name="numero_vehiculo"]').value).toBe('012-65');
  expect(container.querySelector('input[name="numero_vehiculo"]').readOnly).toBe(true);

  fireEvent.change(container.querySelector('input[name="placa"]'), { target: { value: 'GSE-4690' } });
  fireEvent.change(container.querySelector('input[name="marca"]'), { target: { value: 'NISSAN' } });
  fireEvent.change(container.querySelector('input[name="anio_fabricacion"]'), { target: { value: '2012' } });
  fireEvent.submit(container.querySelector('form'));

  await waitFor(() => expect(cuerpoEnviado).toBeTruthy());
  expect(cuerpoEnviado).toMatchObject({ cupo_id: '11', socio_id: '3', numero_vehiculo: '012-65' });
  await waitFor(() => expect(screen.queryByRole('heading', { name: 'Registrar Vehículo' })).toBeNull());
  fireEvent.click(screen.getByRole('button', { name: 'Agregar Vehículo' }));
  fireEvent.change(container.querySelector('select[name="socio_id"]'), { target: { value: '3' } });
  expect(screen.queryByLabelText(/Cupo del socio/)).toBeNull();
  expect(container.querySelector('input[name="numero_vehiculo"]').value).toBe('');
});

it('si un socio tiene varios cupos pide elegir cuál recibirá el vehículo', async () => {
  globalThis.fetch = vi.fn(async (url) => {
    const ruta = String(url);
    if (ruta.includes('/cupos?select=1')) return respuesta([
      { id: 11, socio_id: 3, numero: '012-65', vehiculo: null },
      { id: 12, socio_id: 3, numero: '012-66', vehiculo: null },
    ]);
    if (ruta.includes('/socios?select=1')) return respuesta([{ id: 3, nombre: 'Jose Alexander' }]);
    return respuesta({ data: [], current_page: 1, last_page: 1, total: 0 });
  });

  const { container } = render(<MemoryRouter><AuthProvider><VehiculosScreen /></AuthProvider></MemoryRouter>);
  fireEvent.click(screen.getByRole('button', { name: 'Agregar Vehículo' }));
  await screen.findByRole('option', { name: /Jose Alexander/ });
  fireEvent.change(container.querySelector('select[name="socio_id"]'), { target: { value: '3' } });

  expect(screen.getByLabelText(/Cupo del socio/).value).toBe('');
  expect(container.querySelector('input[name="numero_vehiculo"]').value).toBe('');
  fireEvent.change(screen.getByLabelText(/Cupo del socio/), { target: { value: '12' } });
  expect(container.querySelector('input[name="numero_vehiculo"]').value).toBe('012-66');
});

afterEach(() => {
  cleanup();
  clearAuthToken();
  localStorage.clear();
  vi.restoreAllMocks();
});

it('al paginar solo consulta la nueva página y conserva los catálogos', async () => {
  globalThis.fetch = vi.fn(async (url) => {
    const ruta = String(url);
    if (ruta.includes('/socios?select=1')) return respuesta([{ id: 3, nombre: 'Ana' }]);
    if (ruta.includes('/cupos?select=1')) return respuesta([]);
    const pagina = Number(new URL(ruta).searchParams.get('page'));
    return respuesta({ data: [unidad], current_page: pagina, last_page: 2, total: 26, from: pagina, to: pagina, per_page: 25 });
  });

  render(<MemoryRouter><AuthProvider><VehiculosScreen /></AuthProvider></MemoryRouter>);
  const siguiente = await screen.findByRole('button', { name: /Siguiente/ });
  expect(siguiente.disabled).toBe(false);
  fireEvent.click(siguiente);
  await screen.findByText('Página 2 de 2');
  await waitFor(() => expect(fetch.mock.calls.map(([url]) => String(url))).toEqual(
    expect.arrayContaining([expect.stringContaining('/vehiculos?page=2')]),
  ));
  expect(fetch.mock.calls.filter(([url]) => String(url).includes('/socios?select=1'))).toHaveLength(1);
  expect(fetch.mock.calls.filter(([url]) => String(url).includes('/cupos?select=1'))).toHaveLength(1);
});

it('busca en el servidor despues de escribir y vuelve a la primera pagina', async () => {
  vi.useFakeTimers();
  try {
    render(<MemoryRouter><AuthProvider><VehiculosScreen /></AuthProvider></MemoryRouter>);
    await act(async () => { await vi.advanceTimersByTimeAsync(0); });
    const consultas = () => fetch.mock.calls.filter(([url]) => String(url).includes('/vehiculos?'));
    expect(consultas()).toHaveLength(1);

    fireEvent.change(screen.getByPlaceholderText('Buscar unidad, placa o socio...'), { target: { value: 'Lu' } });
    fireEvent.change(screen.getByPlaceholderText('Buscar unidad, placa o socio...'), { target: { value: 'Luis' } });
    await act(async () => { await vi.advanceTimersByTimeAsync(399); });
    expect(consultas()).toHaveLength(1);
    await act(async () => { await vi.advanceTimersByTimeAsync(1); });
    expect(consultas()).toHaveLength(2);
    expect(consultas()[1][0]).toContain('page=1');
    expect(consultas()[1][0]).toContain('search=Luis');
  } finally {
    vi.useRealTimers();
  }
});

describe('papeles del vehículo', () => {
  it('muestra las vigencias y carga ambas fechas al editar', async () => {
    render(<AuthProvider><VehiculosScreen /></AuthProvider>);
    expect(await screen.findByText('Matrícula: Vigente')).toBeTruthy();
    expect(screen.getByText('Habilitación: Vigente')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Editar unidad 012-07' }));
    expect(screen.getByLabelText('Caducidad de matrícula').value).toBe('2027-01-01');
    expect(screen.getByLabelText('Caducidad de habilitación').value).toBe('2027-02-01');

    fireEvent.change(screen.getByLabelText('Caducidad de habilitación'), { target: { value: '2028-02-01' } });
    fireEvent.submit(screen.getByRole('button', { name: 'Guardar Vehículo' }).closest('form'));
    await waitFor(() => expect(fetch).toHaveBeenCalledWith(
      expect.stringContaining('/vehiculos/7'),
      expect.objectContaining({ method: 'PUT', body: expect.stringContaining('"fecha_caducidad_habilitacion":"2028-02-01"') }),
    ));
  });
});
