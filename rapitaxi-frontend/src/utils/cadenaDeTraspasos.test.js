import { expect, it } from 'vitest';
import { problemasDeLaCadena, ordenarCadena } from './cadenaDeTraspasos';

// Los tres dueños de la carpeta 012-53: Tito (1), Álvaro (2) y Ángel (3).
const cadenaCompleta = [
  { socio_anterior_id: '', socio_nuevo_id: 1, fecha_traspaso: '2014-03-10' },
  { socio_anterior_id: 1, socio_nuevo_id: 2, fecha_traspaso: '2018-07-02' },
  { socio_anterior_id: 2, socio_nuevo_id: 3, fecha_traspaso: '2022-01-20' },
];

it('acepta una cadena que encadena y termina en el dueño actual', () => {
  expect(problemasDeLaCadena(cadenaCompleta, 3)).toEqual([]);
});

it('ordena por fecha aunque se escriban en desorden', () => {
  const desordenada = [cadenaCompleta[2], cadenaCompleta[0], cadenaCompleta[1]];

  expect(ordenarCadena(desordenada).map((e) => e.fecha_traspaso))
    .toEqual(['2014-03-10', '2018-07-02', '2022-01-20']);

  // Y por eso una cadena escrita al revés sigue siendo válida.
  expect(problemasDeLaCadena(desordenada, 3)).toEqual([]);
});

it('avisa del eslabón que falta', () => {
  const sinElDelMedio = [cadenaCompleta[0], cadenaCompleta[2]];

  const problemas = problemasDeLaCadena(sinElDelMedio, 3);

  expect(problemas).toHaveLength(1);
  expect(problemas[0]).toContain('Falta un eslabón');
});

it('avisa cuando la cadena no termina en el dueño actual', () => {
  const problemas = problemasDeLaCadena(cadenaCompleta.slice(0, 2), 3);

  expect(problemas).toHaveLength(1);
  expect(problemas[0]).toContain('dueño actual');
});

it('no se queja de las filas que todavía se están escribiendo', () => {
  const aMedias = [...cadenaCompleta, { socio_anterior_id: 3, socio_nuevo_id: '', fecha_traspaso: '' }];

  expect(problemasDeLaCadena(aMedias, 3)).toEqual([]);
});

it('rechaza al socio que se cede la unidad a sí mismo', () => {
  const problemas = problemasDeLaCadena(
    [{ socio_anterior_id: 3, socio_nuevo_id: 3, fecha_traspaso: '2020-05-05' }],
    3
  );

  expect(problemas[0]).toContain('entregando y recibiendo');
});
