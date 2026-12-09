// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import BuscadorVehiculo from './BuscadorVehiculo';

afterEach(() => cleanup());

it('busca por placa y selecciona solo la unidad, sin mostrar el socio', () => {
  const onSelect = vi.fn();
  render(<BuscadorVehiculo vehiculos={[
    { id: 1, numero_vehiculo: '012-01', placa: 'MBC-4650', socio: { nombre: 'Nombre privado' } },
    { id: 2, numero_vehiculo: '012-02', placa: 'ABC-1234', socio: { nombre: 'Otro nombre' } },
  ]} value="" onSelect={onSelect} />);

  const buscar = screen.getByRole('combobox', { name: 'Seleccionar vehículo' });
  fireEvent.change(buscar, { target: { value: 'ABC' } });
  expect(screen.queryByText(/Nombre privado|Otro nombre/)).toBeNull();
  const opcion = screen.getByRole('option', { name: 'Unidad 012-02 | ABC-1234' });
  fireEvent.click(opcion);
  expect(onSelect).toHaveBeenLastCalledWith('2');
  expect(buscar.value).toBe('Unidad 012-02 | ABC-1234');
  expect(screen.queryByRole('listbox')).toBeNull();
});
