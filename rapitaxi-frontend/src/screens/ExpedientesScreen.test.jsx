// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import ExpedientesScreen from './ExpedientesScreen';

vi.mock('../lib/apiClient', () => ({ apiClient: { get: vi.fn(async () => []) } }));
vi.mock('../utils/feedback', () => ({
  showErrorToast: vi.fn(),
  showSuccessToast: vi.fn(),
}));

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  sessionStorage.clear();
});

it('guarda las etiquetas de varios trámites dentro de un solo PDF', async () => {
  let cuerpoEnviado;
  vi.stubGlobal('fetch', vi.fn(async (url, opciones = {}) => {
    const ruta = String(url);
    let datos;
    if (ruta.endsWith('/expedientes/catalogo')) datos = { tipos: [
      { valor: 'cambio_socio', etiqueta: 'Resolución de cambio de socio', ambito: 'socio', vence: false },
      { valor: 'habilitacion', etiqueta: 'Resolución de habilitación', ambito: 'vehiculo', vence: true },
    ] };
    else if (ruta.endsWith('/expedientes/resumen')) datos = { socios: [] };
    else if (ruta.includes('/socios?select=1')) datos = [{ id: 1, nombre: 'Socio de prueba', vehiculos: [] }];
    else if (ruta.includes('/expedientes?socio_id=')) datos = [];
    else if (ruta.endsWith('/expedientes') && opciones.method === 'POST') {
      cuerpoEnviado = opciones.body;
      datos = { expediente: { id: 8, nombre_documento: 'Resolución conjunta', tipo_documento: 'pdf',
        tipo_etiqueta: 'Resolución de cambio de socio', etiquetas_legibles: ['Resolución de habilitación', 'Resolución de deshabilitación'],
        estado_vigencia: 'Sin vencimiento', created_at: '2026-01-01T00:00:00Z' } };
    } else throw new Error(`Ruta inesperada: ${ruta}`);
    return { ok: true, json: async () => datos };
  }));

  const { container } = render(<ExpedientesScreen />);
  fireEvent.click(await screen.findByRole('button', { name: /Socio de prueba/ }));
  fireEvent.click(screen.getByRole('button', { name: 'Subir Documento' }));
  fireEvent.change(screen.getByPlaceholderText('Ej: Matrícula 2026'), { target: { value: 'Resolución conjunta' } });
  fireEvent.change(screen.getByDisplayValue('-- Selecciona el tipo --'), { target: { value: 'cambio_socio' } });
  fireEvent.click(await screen.findByRole('checkbox', { name: 'Resolución de habilitación' }));
  fireEvent.click(screen.getByRole('checkbox', { name: 'Resolución de deshabilitación' }));
  fireEvent.change(container.querySelector('input[type="file"]'), { target: { files: [new File(['pdf'], 'resolucion.pdf', { type: 'application/pdf' })] } });
  fireEvent.submit(screen.getByRole('button', { name: 'Empezar subida' }).closest('form'));

  await waitFor(() => expect(cuerpoEnviado).toBeTruthy());
  expect(cuerpoEnviado.get('tipo_expediente')).toBe('cambio_socio');
  expect(JSON.parse(cuerpoEnviado.get('etiquetas'))).toEqual(['habilitacion', 'deshabilitacion']);
  expect(screen.getByText('Resolución de deshabilitación')).toBeTruthy();
});

it('edita los datos de un documento sin exigir otro archivo', async () => {
  const documento = {
    id: 7,
    socio_id: 1,
    vehiculo_id: null,
    nombre_documento: 'Cédula anterior',
    tipo_expediente: 'cedula',
    tipo_etiqueta: 'Cédula de identidad',
    tipo_documento: 'pdf',
    numero_documento: '123',
    fecha_emision: '2024-01-01',
    fecha_vencimiento: '2028-01-01',
    estado_vigencia: 'Vigente',
    created_at: '2026-01-01T00:00:00Z',
  };
  let cuerpoEnviado;
  vi.stubGlobal('fetch', vi.fn(async (url, opciones = {}) => {
    const ruta = String(url);
    let datos;
    if (ruta.endsWith('/expedientes/catalogo')) datos = { tipos: [{ valor: 'cedula', etiqueta: 'Cédula de identidad', ambito: 'socio', vence: true }] };
    else if (ruta.endsWith('/expedientes/resumen')) datos = { socios: [] };
    else if (ruta.includes('/socios?select=1')) datos = [{ id: 1, nombre: 'Socio de prueba', cedula: '123', vehiculos: [] }];
    else if (ruta.includes('/expedientes?socio_id=')) datos = [documento];
    else if (ruta.endsWith('/expedientes/7') && opciones.method === 'POST') {
      cuerpoEnviado = opciones.body;
      datos = { expediente: { ...documento, nombre_documento: cuerpoEnviado.get('nombre_documento') } };
    } else throw new Error(`Ruta inesperada: ${ruta}`);
    return { ok: true, json: async () => datos };
  }));

  render(<ExpedientesScreen />);
  fireEvent.click(await screen.findByRole('button', { name: /Socio de prueba/ }));
  fireEvent.click(await screen.findByRole('button', { name: 'Editar Cédula anterior' }));
  expect(screen.getByText('Editar documento')).toBeTruthy();
  fireEvent.change(screen.getByDisplayValue('Cédula anterior'), { target: { value: 'Cédula corregida' } });
  fireEvent.click(screen.getByRole('button', { name: 'Guardar cambios' }));

  await waitFor(() => expect(cuerpoEnviado).toBeTruthy());
  expect(cuerpoEnviado.get('_method')).toBe('PATCH');
  expect(cuerpoEnviado.get('nombre_documento')).toBe('Cédula corregida');
  expect(cuerpoEnviado.has('archivo')).toBe(false);
  expect(await screen.findByText('Cédula corregida')).toBeTruthy();
});

it('suma los obligatorios del socio y de su unidad en el panel administrativo', async () => {
  vi.stubGlobal('fetch', vi.fn(async (url) => {
    const ruta = String(url);
    let datos;
    if (ruta.endsWith('/expedientes/catalogo')) datos = { tipos: [] };
    else if (ruta.endsWith('/expedientes/resumen')) datos = {
      socios: [{ socio_id: 1, obligatorios_presentes: 1, obligatorios_totales: 1, faltantes: [], vencidos: [], por_vencer: [], completo: true }],
      unidades: [{ socio_id: 1, numero_vehiculo: '012-28', obligatorios_presentes: 0, obligatorios_totales: 2, faltantes: [
        { tipo: 'matricula', etiqueta: 'Matrícula del vehículo' },
        { tipo: 'habilitacion', etiqueta: 'Resolución de habilitación' },
      ], vencidos: [], por_vencer: [], completo: false }],
    };
    else if (ruta.includes('/socios?select=1')) datos = [{ id: 1, nombre: 'Socio de prueba', vehiculos: [{ id: 2, numero_vehiculo: '012-28' }] }];
    else if (ruta.includes('/expedientes?socio_id=')) datos = [];
    else throw new Error(`Ruta inesperada: ${ruta}`);
    return { ok: true, json: async () => datos };
  }));

  render(<ExpedientesScreen />);
  expect(await screen.findByText('1/3')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: /Socio de prueba/ }));
  expect(await screen.findByText(/Matrícula del vehículo \(unidad 012-28\)/)).toBeTruthy();
  expect(screen.getByText(/Resolución de habilitación \(unidad 012-28\)/)).toBeTruthy();
});
