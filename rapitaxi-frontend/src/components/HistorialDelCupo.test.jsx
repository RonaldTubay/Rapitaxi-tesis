// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import HistorialDelCupo from './HistorialDelCupo';

vi.mock('../utils/feedback', () => ({
  showErrorToast: vi.fn(),
  showSuccessToast: vi.fn(),
}));

const unidad = { id: 53, numero_vehiculo: '012-53', placa: 'MBC-4650', socio_id: 3 };

// Los tres dueños de la carpeta 012-53.
const TITO = { id: 1, nombre: 'Tito Zambrano', cedula: '1712345678' };
const ALVARO = { id: 2, nombre: 'Alvaro Piloso', cedula: '1712345679' };
const ANGEL = { id: 3, nombre: 'Angel Moreira', cedula: '1712345670' };

const acta = {
  id: 90, socio_id: 2, nombre_documento: 'Cesión de Alvaro a Angel', tipo_documento: 'pdf',
};

let historial;

const get = vi.fn(async (ruta) => {
  if (ruta.includes('/traspasos')) {
    return { unidad: { ...unidad, socio_actual: ANGEL }, traspasos: historial };
  }
  if (ruta.includes('/socios?')) return [TITO, ALVARO, ANGEL];
  if (ruta.includes('tipo=cesion')) return [acta];
  if (ruta.includes('/download')) return { url: 'https://r2.example/cesion.pdf' };
  return [];
});

vi.mock('../lib/apiClient', () => ({
  apiClient: {
    get: (...args) => get(...args),
    put: vi.fn(async () => ({ message: 'ok' })),
    post: vi.fn(async () => ({ socio: {} })),
  },
  ApiError: class ApiError extends Error {},
}));

beforeEach(() => { historial = []; });
afterEach(() => { cleanup(); vi.clearAllMocks(); });

describe('cesiones anteriores de un cupo', () => {
  it('avisa de que la cadena no termina en el dueño actual y bloquea el guardado', async () => {
    render(<HistorialDelCupo vehiculo={unidad} onCerrar={() => {}} />);

    fireEvent.click(await screen.findByRole('button', { name: /Añadir una cesión/ }));

    // Una cesión que deja el cupo en manos de Álvaro, no del dueño actual.
    const fila = within(screen.getByRole('listitem', { name: 'Cesión 1' }));
    fireEvent.change(fila.getAllByRole('combobox')[1], { target: { value: String(ALVARO.id) } });
    fireEvent.change(fila.getByLabelText(/Fecha del acta/i), { target: { value: '2018-07-02' } });

    expect(await screen.findByText(/no deja la unidad en manos de su dueño actual/)).toBeTruthy();
    expect(screen.getByRole('button', { name: /Guardar historial/ }).disabled).toBe(true);
  });

  it('acepta la cadena completa y deja guardar', async () => {
    render(<HistorialDelCupo vehiculo={unidad} onCerrar={() => {}} />);

    fireEvent.click(await screen.findByRole('button', { name: /Añadir una cesión/ }));
    const primera = within(screen.getByRole('listitem', { name: 'Cesión 1' }));
    fireEvent.change(primera.getAllByRole('combobox')[1], { target: { value: String(ALVARO.id) } });
    fireEvent.change(primera.getByLabelText(/Fecha del acta/i), { target: { value: '2018-07-02' } });

    fireEvent.click(screen.getByRole('button', { name: /Añadir una cesión/ }));
    const segunda = within(screen.getByRole('listitem', { name: 'Cesión 2' }));
    // La segunda fila ya trae a Álvaro como quien entrega: se autorrellena.
    expect(segunda.getAllByRole('combobox')[0].value).toBe(String(ALVARO.id));
    fireEvent.change(segunda.getAllByRole('combobox')[1], { target: { value: String(ANGEL.id) } });
    fireEvent.change(segunda.getByLabelText(/Fecha del acta/i), { target: { value: '2022-01-20' } });

    expect(await screen.findByText(/La cadena encaja y termina en el dueño actual/)).toBeTruthy();
    expect(screen.getByRole('button', { name: /Guardar historial/ }).disabled).toBe(false);
  });

  it('abre la carta de cesión en el visor', async () => {
    render(<HistorialDelCupo vehiculo={unidad} onCerrar={() => {}} />);

    fireEvent.click(await screen.findByRole('button', { name: /Añadir una cesión/ }));
    const fila = within(screen.getByRole('listitem', { name: 'Cesión 1' }));
    const selects = fila.getAllByRole('combobox');
    fireEvent.change(selects[0], { target: { value: String(ALVARO.id) } });
    fireEvent.change(selects[1], { target: { value: String(ANGEL.id) } });

    // El acta de Álvaro ya es elegible, porque él es parte de esta cesión.
    await waitFor(() => expect(fila.getByRole('option', { name: acta.nombre_documento })).toBeTruthy());
    fireEvent.change(fila.getAllByRole('combobox')[2], { target: { value: String(acta.id) } });

    fireEvent.click(fila.getByTitle('Leer esta carta mientras transcribes'));

    await waitFor(() => expect(get).toHaveBeenCalledWith(`/expedientes/${acta.id}/download`));
    await waitFor(() => expect(screen.getByTitle(acta.nombre_documento).getAttribute('src'))
      .toBe('https://r2.example/cesion.pdf'));
  });

  it('muestra con candado los traspasos que el sistema registró', async () => {
    historial = [{
      id: 7, es_historico: false, fecha_traspaso: '2025-05-05',
      socio_anterior: ALVARO, socio_nuevo: ANGEL,
      socio_anterior_id: ALVARO.id, socio_nuevo_id: ANGEL.id,
    }];

    render(<HistorialDelCupo vehiculo={unidad} onCerrar={() => {}} />);

    expect(await screen.findByText(/Traspasos registrados por el sistema/)).toBeTruthy();
    expect(screen.getByText(/De Alvaro Piloso a Angel Moreira/)).toBeTruthy();
  });
});
