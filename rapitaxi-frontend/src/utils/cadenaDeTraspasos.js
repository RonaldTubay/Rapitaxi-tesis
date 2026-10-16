/**
 * La linea de tiempo de a quien pertenecio un cupo, comprobada en el navegador.
 *
 * Es la misma regla que aplica App\Support\CadenaDeTraspasos en el servidor, que
 * es quien manda: esto solo existe para que quien transcribe una carpeta vea el
 * hueco mientras escribe, en vez de enterarse al guardar y perder el trabajo.
 *
 * Quien recibe en un eslabon tiene que ser quien entrega en el siguiente, y el
 * ultimo tiene que dejar la unidad en manos de su dueño actual:
 *
 *   (nadie) -> Tito  |  Tito -> Alvaro  |  Alvaro -> Angel     unidad: Angel
 */

const comoNumero = (valor) => (valor === '' || valor === null || valor === undefined ? null : Number(valor));

/** Por fecha, y a igualdad de fecha por el orden en que se escribieron. */
export const ordenarCadena = (eslabones) =>
  eslabones
    .map((eslabon, posicion) => ({ eslabon, posicion }))
    .sort((a, b) => {
      const fechaA = a.eslabon.fecha_traspaso || '';
      const fechaB = b.eslabon.fecha_traspaso || '';
      if (fechaA !== fechaB) return fechaA < fechaB ? -1 : 1;
      return a.posicion - b.posicion;
    })
    .map(({ eslabon }) => eslabon);

/**
 * Los problemas de una cadena, en mensajes para leer.
 *
 * Devuelve vacio cuando la cadena se sostiene. Los eslabones a los que todavia
 * les falta un dato se ignoran: quien esta escribiendo la fila no necesita que
 * se le avise de que aun no la ha terminado.
 *
 * @param {Array} eslabones  Cesiones con socio_anterior_id, socio_nuevo_id y fecha_traspaso.
 * @param {number} duenoActualId  El socio a nombre de quien figura la unidad.
 */
export const problemasDeLaCadena = (eslabones, duenoActualId) => {
  const completos = eslabones.filter((e) => e.socio_nuevo_id !== '' && e.fecha_traspaso);

  if (completos.length === 0) return [];

  const ordenados = ordenarCadena(completos);
  const problemas = [];
  let anterior = null;

  ordenados.forEach((eslabon) => {
    const entrega = comoNumero(eslabon.socio_anterior_id);
    const recibe = comoNumero(eslabon.socio_nuevo_id);

    if (entrega !== null && entrega === recibe) {
      problemas.push(`${eslabon.fecha_traspaso}: el mismo socio aparece entregando y recibiendo la unidad.`);
    }

    if (anterior === null) {
      anterior = eslabon;
      return;
    }

    if (entrega !== comoNumero(anterior.socio_nuevo_id)) {
      problemas.push(
        `${eslabon.fecha_traspaso}: quien entrega la unidad no es quien la recibió en la cesión anterior (${anterior.fecha_traspaso}). Falta un eslabón.`
      );
    }

    anterior = eslabon;
  });

  const ultimo = ordenados[ordenados.length - 1];

  if (comoNumero(ultimo.socio_nuevo_id) !== comoNumero(duenoActualId)) {
    problemas.push(
      `La última cesión (${ultimo.fecha_traspaso}) no deja la unidad en manos de su dueño actual. La cadena tiene que terminar en él.`
    );
  }

  return problemas;
};
