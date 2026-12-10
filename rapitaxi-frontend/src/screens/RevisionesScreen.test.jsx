// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import RevisionesScreen from './RevisionesScreen';

vi.mock('../utils/feedback', () => ({ showErrorToast: vi.fn(), showSuccessToast: vi.fn() }));

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  localStorage.clear();
});

it('envía la fecha de vencimiento al registrar una revisión aprobada', async () => {
  const peticiones = vi.fn(async (url, opciones = {}) => ({
    ok: true,
    headers: { get: () => 'application/json' },
    json: async () => {
      if (opciones.method === 'POST') return { revision: { id: 7, fecha_revision: '2026-02-03' } };
      if (url.includes('/vehiculos')) return [{ id: 1, numero_vehiculo: '012-01', placa: 'MBC-4650' }];
      return { data: [], total: 0 };
    },
  }));
  vi.stubGlobal('fetch', peticiones);
  const { container } = render(<RevisionesScreen />);

  fireEvent.click(screen.getByRole('button', { name: 'Registrar Trámite' }));
  await screen.findByRole('option', { name: /012-01/ });
  fireEvent.change(container.querySelector('[name="vehiculo_id"]'), { target: { value: '1' } });
  fireEvent.change(container.querySelector('[name="fecha_revision"]'), { target: { value: '2026-02-03' } });
  fireEvent.change(container.querySelector('[name="fecha_vencimiento"]'), { target: { value: '2027-02-03' } });
  fireEvent.submit(container.querySelector('form'));

  await waitFor(() => expect(peticiones.mock.calls.some(([, opciones]) => opciones?.method === 'POST')).toBe(true));
  const [, opciones] = peticiones.mock.calls.find(([, configuracion]) => configuracion?.method === 'POST');
  expect(JSON.parse(opciones.body)).toMatchObject({
    vehiculo_id: '1',
    fecha_revision: '2026-02-03',
    fecha_vencimiento: '2027-02-03',
    estado: 'Aprobada',
  });
});
