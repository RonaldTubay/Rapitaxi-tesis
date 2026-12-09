// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import LibrosContablesScreen from './LibrosContablesScreen';

vi.mock('../utils/feedback', () => ({ showErrorToast: vi.fn(), showSuccessToast: vi.fn() }));

afterEach(() => { cleanup(); vi.unstubAllGlobals(); localStorage.clear(); });

it('muestra el área de carga y envía el PDF elegido', async () => {
  const peticiones = vi.fn(async (_url, opciones = {}) => ({
    ok: true,
    json: async () => opciones.method === 'POST'
      ? { libro: { id: 1, titulo: 'Balance', mes_anio: 'octubre/2026' } }
      : [],
  }));
  vi.stubGlobal('fetch', peticiones);
  const { container } = render(<LibrosContablesScreen />);
  fireEvent.click(screen.getByRole('button', { name: 'Subir PDF' }));

  expect(screen.getByText('Haz clic para subir el libro contable')).toBeTruthy();
  fireEvent.change(screen.getByPlaceholderText('Titulo'), { target: { value: 'Balance' } });
  fireEvent.change(screen.getByPlaceholderText('Mes/Ano'), { target: { value: 'octubre/2026' } });
  const archivo = new File(['contenido'], 'balance.pdf', { type: 'application/pdf' });
  fireEvent.change(screen.getByLabelText('Documento PDF'), { target: { files: [archivo] } });
  expect(screen.getByText('balance.pdf')).toBeTruthy();
  fireEvent.submit(container.querySelector('form'));

  await waitFor(() => expect(peticiones.mock.calls.some(([, opciones]) => opciones?.method === 'POST')).toBe(true));
  const [, opciones] = peticiones.mock.calls.find(([, configuracion]) => configuracion?.method === 'POST');
  expect(opciones.body).toBeInstanceOf(FormData);
  expect(opciones.body.get('documento').name).toBe('balance.pdf');
  expect(opciones.body.get('titulo')).toBe('Balance');
});

it('rechaza un PDF mayor de 10 MB antes de enviarlo', async () => {
  const peticiones = vi.fn(async () => ({ ok: true, json: async () => [] }));
  vi.stubGlobal('fetch', peticiones);
  render(<LibrosContablesScreen />);
  fireEvent.click(screen.getByRole('button', { name: 'Subir PDF' }));
  const archivo = new File(['contenido'], 'balance.pdf', { type: 'application/pdf' });
  Object.defineProperty(archivo, 'size', { value: 10 * 1024 * 1024 + 1 });
  fireEvent.change(screen.getByLabelText('Documento PDF'), { target: { files: [archivo] } });

  expect(screen.getByText('El PDF no puede superar 10 MB.')).toBeTruthy();
  expect(peticiones.mock.calls.some(([, opciones]) => opciones?.method === 'POST')).toBe(false);
});
