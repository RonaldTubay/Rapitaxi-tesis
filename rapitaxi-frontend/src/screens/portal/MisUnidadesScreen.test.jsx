// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import MisUnidadesScreen from './MisUnidadesScreen';

vi.mock('../../lib/apiClient', () => ({
  apiClient: {
    get: vi.fn(async () => ({
      tipos_mantenimiento: ['Cambio de Aceite'],
      unidades: [{
        id: 7, numero_vehiculo: '012-07', placa: 'MAB-1234',
        marca: 'Nissan', tipo_vehiculo: 'Sedán', resumen: 'Sin registro',
        mantenimientos: [], pendientes_revision: [], rechazados: [],
        trabajos_taller: [{
          id: 9, tipo_mantenimiento: 'Reparación de suspensión',
          fecha_mantenimiento: '2026-11-18', naturaleza: 'Correctivo', estado: 'Programado',
          kilometraje_actual: 80000, observaciones: 'Revisión de amortiguadores',
        }],
      }],
    })),
  },
}));
vi.mock('../../utils/feedback', () => ({ showSuccessToast: vi.fn() }));

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  localStorage.clear();
});

it('muestra el trabajo registrado y su estado en la unidad del socio', async () => {
  render(<MisUnidadesScreen />);
  expect(await screen.findByText('Trabajos de mantenimiento')).toBeTruthy();
  expect(screen.getByText('Reparación de suspensión')).toBeTruthy();
  expect(screen.getByText('Programado')).toBeTruthy();
});

it('el socio finaliza el trabajo con recibo y sin elegir una fecha', async () => {
  const enviar = vi.fn(async () => ({
    ok: true,
    json: async () => ({ message: 'Trabajo finalizado.' }),
  }));
  vi.stubGlobal('fetch', enviar);
  render(<MisUnidadesScreen />);
  fireEvent.click(await screen.findByRole('button', { name: 'Finalizar' }));
  expect(screen.queryByLabelText('Fecha')).toBeNull();
  expect(screen.getByText('Haz clic para subir el comprobante')).toBeTruthy();
  expect(screen.getByLabelText('Kilometraje actual').value).toBe('80000');
  expect(screen.getByText('Revisión de amortiguadores')).toBeTruthy();
  expect(screen.queryByRole('textbox', { name: 'Trabajo realizado' })).toBeNull();
  fireEvent.change(screen.getByLabelText('Comprobante o recibo (PDF, JPG o PNG)'), {
    target: { files: [new File(['recibo'], 'recibo.pdf', { type: 'application/pdf' })] },
  });
  expect(screen.getByText('recibo.pdf')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Enviar comprobante y finalizar' }));

  await waitFor(() => expect(enviar).toHaveBeenCalledOnce());
  expect(enviar.mock.calls[0][0]).toContain('/mis-unidades/7/mantenimientos/9');
  const cuerpo = enviar.mock.calls[0][1].body;
  expect(cuerpo.get('estado')).toBe('Completado');
  expect(cuerpo.get('_method')).toBe('PUT');
  expect(cuerpo.get('comprobante').name).toBe('recibo.pdf');
  expect(cuerpo.has('fecha_mantenimiento')).toBe(false);
  expect(cuerpo.has('observaciones')).toBe(false);
});

it('avisa cuando el recibo supera dos MB y no lo envía', async () => {
  const enviar = vi.fn();
  vi.stubGlobal('fetch', enviar);
  render(<MisUnidadesScreen />);
  fireEvent.click(await screen.findByRole('button', { name: 'Finalizar' }));
  fireEvent.change(screen.getByLabelText('Comprobante o recibo (PDF, JPG o PNG)'), {
    target: { files: [new File([new Uint8Array(2 * 1024 * 1024 + 1)], 'grande.pdf', { type: 'application/pdf' })] },
  });
  expect(screen.getByRole('alert').textContent).toContain('2 MB');
  expect(screen.getByText('Haz clic para subir el comprobante')).toBeTruthy();
  expect(enviar).not.toHaveBeenCalled();
});

it('envia el nombre escrito cuando el socio elige Otro', async () => {
  const enviar = vi.fn(async () => ({
    ok: true,
    json: async () => ({ message: 'Registro enviado.' }),
  }));
  vi.stubGlobal('fetch', enviar);

  const { container } = render(<MisUnidadesScreen />);
  fireEvent.click(await screen.findByRole('button', { name: 'Registrar mantenimiento' }));

  fireEvent.change(screen.getAllByRole('combobox')[0], { target: { value: 'Otro' } });
  fireEvent.change(screen.getByLabelText('Nombre del trabajo'), { target: { value: 'Reparación del radiador' } });
  fireEvent.change(container.querySelector('input[name="kilometraje_actual"]'), { target: { value: '80000' } });
  fireEvent.change(container.querySelector('textarea[name="observaciones"]'), { target: { value: 'Se reemplazó el radiador.' } });
  fireEvent.change(container.querySelector('input[type="file"]'), {
    target: { files: [new File(['respaldo'], 'factura.pdf', { type: 'application/pdf' })] },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Enviar registro' }));

  await waitFor(() => expect(enviar).toHaveBeenCalledOnce());
  const cuerpo = enviar.mock.calls[0][1].body;
  expect(cuerpo.get('tipo_mantenimiento')).toBe('Reparación del radiador');
  expect(cuerpo.has('tipo_personalizado')).toBe(false);
});
