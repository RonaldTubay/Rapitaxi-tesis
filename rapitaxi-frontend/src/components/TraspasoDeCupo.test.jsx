// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import TraspasoDeCupo from './TraspasoDeCupo';

const mocks = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(), success: vi.fn() }));
vi.mock('../lib/apiClient', () => ({ apiClient: { get: mocks.get, post: mocks.post }, ApiError: class ApiError extends Error {} }));
vi.mock('../utils/feedback', () => ({ showSuccessToast: mocks.success }));

afterEach(() => { cleanup(); vi.clearAllMocks(); });

it('registra al socio entrante y sube el acta desde el mismo formulario', async () => {
  mocks.get.mockImplementation(async (ruta) => ruta.includes('/traspasos')
    ? { unidad: { socio_actual: { id: 1, nombre: 'Socio saliente' } }, traspasos: [] }
    : []);
  mocks.post.mockResolvedValue({ message: 'Traspaso registrado.' });
  const actualizado = vi.fn();
  render(<TraspasoDeCupo vehiculo={{ id: 4, numero_vehiculo: '012-14', placa: 'MAA-1705', socio_id: 1 }}
    socios={[]} onCerrar={vi.fn()} onTraspasoHecho={actualizado} />);

  fireEvent.change(screen.getByLabelText('Nombre completo'), { target: { value: 'Nueva Persona Socia' } });
  fireEvent.change(screen.getByLabelText('Cédula'), { target: { value: '1712345675' } });
  fireEvent.change(screen.getByLabelText('Correo electrónico'), { target: { value: 'nueva@rapitaxi.test' } });
  const archivo = new File(['contenido'], 'acta.pdf', { type: 'application/pdf' });
  fireEvent.change(screen.getByText('Haz clic para subir el acta').closest('label').querySelector('input'), {
    target: { files: [archivo] },
  });
  expect(screen.getByText('acta.pdf')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Registrar traspaso' }));

  await waitFor(() => expect(mocks.post).toHaveBeenCalledOnce());
  const [ruta, datos] = mocks.post.mock.calls[0];
  expect(ruta).toBe('/vehiculos/4/traspasos');
  expect(datos.get('socio_nuevo[nombre]')).toBe('Nueva Persona Socia');
  expect(datos.get('socio_nuevo[cedula]')).toBe('1712345675');
  expect(datos.get('archivo_acta').name).toBe('acta.pdf');
  expect(datos.has('socio_nuevo_id')).toBe(false);
  await waitFor(() => expect(actualizado).toHaveBeenCalledOnce());
});
