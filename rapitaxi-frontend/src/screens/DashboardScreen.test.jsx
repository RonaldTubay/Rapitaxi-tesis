// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import DashboardScreen from './DashboardScreen';

vi.mock('../hooks/useEmpresa', () => ({ useEmpresa: () => ({ razon_social: 'Rapitaxi' }) }));

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

it('avisa en el dashboard de una aprobación pendiente y enlaza a Mantenimiento', async () => {
  vi.stubGlobal('fetch', vi.fn(async () => ({
    ok: true,
    json: async () => ({
      kpis: { socios_activos: 1, flota_total: 1, vehiculos_al_dia: 0, taller_pendientes: 0, unidades_sin_mantenimiento: 0, meses_sin_mantenimiento: 6 },
      mantenimientos_por_aprobar: {
        total: 1,
        recientes: [{ id: 9, numero_vehiculo: '012-50', tipo_mantenimiento: 'Cambio de Aceite', socio: 'Socio de Prueba' }],
      },
      actividad_reciente: [], documentos: {}, permiso_operacion: {},
    }),
  })));

  render(<MemoryRouter><DashboardScreen /></MemoryRouter>);

  const aviso = await screen.findByRole('link', { name: /1 mantenimiento pendiente de aprobación/ });
  expect(aviso.getAttribute('href')).toBe('/mantenimiento');
  expect(aviso.textContent).toContain('Unidad 012-50 · Cambio de Aceite');
  expect(aviso.textContent).toContain('Socio de Prueba');
  expect(aviso.parentElement.children[1]).toBe(aviso);
  expect(aviso.parentElement.children[0].textContent).toContain('Estatus Legal (RTV)');
  expect(aviso.parentElement.children[2].textContent).toContain('Últimos mantenimientos');
  expect(screen.getByText('Mantenimientos pendientes')).toBeTruthy();
  expect(screen.getByText('Sin mantenimiento reciente')).toBeTruthy();
});
