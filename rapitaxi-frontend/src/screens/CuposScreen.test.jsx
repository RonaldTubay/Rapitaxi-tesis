// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import CuposScreen from './CuposScreen';
import { apiClient } from '../lib/apiClient';

vi.mock('../lib/apiClient', () => ({
  ApiError: class ApiError extends Error {},
  apiClient: {
    get: vi.fn(async (path) => path === '/socios?select=1'
      ? [{ id: 4, nombre: 'Monica Garcia', cedula: '1311846230' }]
      : { data: [], total: 0, current_page: 1, last_page: 1, per_page: 25 }),
    post: vi.fn(async () => ({ cupo: { id: 1, numero: '012-44' } })),
  },
}));
vi.mock('../utils/feedback', () => ({ showSuccessToast: vi.fn() }));

afterEach(() => { cleanup(); vi.clearAllMocks(); });

it('registra un cupo para un socio sin pedir datos de vehículo', async () => {
  const { container } = render(<MemoryRouter><CuposScreen /></MemoryRouter>);
  await screen.findByText('No se encontraron cupos.');
  fireEvent.click(screen.getByRole('button', { name: 'Nuevo cupo' }));

  fireEvent.change(container.querySelector('input[placeholder="012-44"]'), { target: { value: '012-44' } });
  fireEvent.change(screen.getByLabelText('Socio titular'), { target: { value: '4' } });
  fireEvent.click(screen.getByRole('button', { name: 'Guardar cupo' }));

  await waitFor(() => expect(apiClient.post).toHaveBeenCalledWith('/cupos', {
    numero: '012-44', socio_id: '4', fecha_asignacion: '',
  }));
  expect(container.querySelector('input[name="placa"]')).toBeNull();
});

it('agrupa las búsquedas rápidas en una sola consulta', async () => {
  vi.useFakeTimers();
  try {
    render(<MemoryRouter><CuposScreen /></MemoryRouter>);
    await act(async () => { await vi.advanceTimersByTimeAsync(0); });
    const consultas = () => apiClient.get.mock.calls.filter(([path]) => path.startsWith('/cupos?'));
    expect(consultas()).toHaveLength(1);

    fireEvent.change(screen.getByRole('textbox', { name: 'Buscar cupo o socio' }), { target: { value: '01' } });
    fireEvent.change(screen.getByRole('textbox', { name: 'Buscar cupo o socio' }), { target: { value: '012' } });
    await act(async () => { await vi.advanceTimersByTimeAsync(399); });
    expect(consultas()).toHaveLength(1);
    await act(async () => { await vi.advanceTimersByTimeAsync(1); });
    await act(async () => { await vi.advanceTimersByTimeAsync(0); });
    expect(consultas()).toHaveLength(2);
    expect(consultas()[1][0]).toContain('search=012');
  } finally {
    vi.useRealTimers();
  }
});
