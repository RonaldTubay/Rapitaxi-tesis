import { useEffect, useState } from 'react';
import { AlertTriangle, CheckCircle2, ExternalLink, Eye, FileText, History, Loader2, Lock, Plus, RefreshCw, Save, Trash2, UserPlus, X } from 'lucide-react';
import { apiClient, ApiError } from '../lib/apiClient';
import { hoyLocal } from '../utils/fechas';
import { showErrorToast, showSuccessToast } from '../utils/feedback';
import { confirmDialog } from '../utils/confirmDialog';
import { isValidCedulaEc, isValidNombrePersona } from '../utils/validators';
import { onlyDigits, limitText } from '../utils/inputFormatters';
import { problemasDeLaCadena, ordenarCadena } from '../utils/cadenaDeTraspasos';

const mensajeDeError = (err, respaldo) => {
  if (!(err instanceof ApiError)) return 'Error de conexión con el servidor.';
  if (err.data?.problemas) return err.data.problemas.join(' ');
  if (err.data?.errors) return Object.values(err.data.errors).flat().join(' ');
  return err.data?.message || respaldo;
};

const ESLABON_VACIO = {
  socio_anterior_id: '',
  socio_nuevo_id: '',
  fecha_traspaso: '',
  numero_resolucion: '',
  expediente_id: '',
  sin_acta: false,
  observaciones: '',
};

/**
 * Transcribir las cartas de cesion de una carpeta del archivo fisico.
 *
 * De las 66 carpetas de la compañia, 56 tienen al menos una carta de cesion y
 * varias tienen dos o tres: el cupo se vendio mas de una vez. Esta pantalla es
 * para escribir esa cadena entera, con los PDF delante.
 *
 * Se guarda la carpeta completa de una sola vez, no una cesion cada vez: una
 * cadena a medias esta rota por definicion (mientras falte el ultimo eslabon no
 * termina en el dueño actual), asi que validar y guardar fila a fila impediria
 * llegar al final.
 */
const HistorialDelCupo = ({ vehiculo, onCerrar, onHistorialGuardado }) => {
  const [cargando, setCargando] = useState(true);
  const [guardando, setGuardando] = useState(false);
  const [error, setError] = useState('');

  const [socioActual, setSocioActual] = useState(null);
  // Los traspasos ocurridos bajo el sistema: se muestran, no se tocan.
  const [inmutables, setInmutables] = useState([]);
  const [eslabones, setEslabones] = useState([]);
  const [socios, setSocios] = useState([]);
  const [actas, setActas] = useState([]);

  // Alta rapida de quien cedio el cupo: casi nunca esta registrado, y obligar a
  // salir de aqui para crearlo haria la transcripcion insoportable.
  const [nuevoHistorico, setNuevoHistorico] = useState(null);
  const [creandoHistorico, setCreandoHistorico] = useState(false);

  // El PDF de la carta, al lado del formulario. Transcribir 56 carpetas
  // saltando entre el visor del sistema operativo y el navegador es la parte
  // mas cansada del trabajo, y donde mas facil se cuela una errata.
  const [documentoAbierto, setDocumentoAbierto] = useState(null);
  const [abriendoDocumento, setAbriendoDocumento] = useState(false);

  useEffect(() => {
    let vigente = true;

    const cargar = async () => {
      try {
        const [datos, listaSocios] = await Promise.all([
          apiClient.get(`/vehiculos/${vehiculo.id}/traspasos`),
          // Con los historicos: son justamente los que hay que poder nombrar.
          apiClient.get('/socios?select=1&incluir_historicos=1'),
        ]);

        if (!vigente) return;

        setSocioActual(datos.unidad?.socio_actual || null);
        setInmutables((datos.traspasos || []).filter((t) => !t.es_historico));
        setEslabones(
          ordenarCadena((datos.traspasos || []).filter((t) => t.es_historico)).map((t) => ({
            socio_anterior_id: t.socio_anterior_id ?? '',
            socio_nuevo_id: t.socio_nuevo_id ?? '',
            fecha_traspaso: t.fecha_traspaso ?? '',
            numero_resolucion: t.numero_resolucion ?? '',
            expediente_id: t.expediente_id ?? '',
            sin_acta: !t.expediente_id,
            observaciones: t.observaciones ?? '',
          }))
        );
        setSocios(listaSocios || []);
      } catch {
        if (vigente) setError('No se pudo cargar el historial de la unidad.');
      } finally {
        if (vigente) setCargando(false);
      }
    };

    cargar();

    Promise.all([
      apiClient.get('/expedientes?tipo=cesion'),
      apiClient.get('/expedientes?tipo=cambio_socio'),
    ])
      .then(([cesiones, cambios]) => { if (vigente) setActas([...cesiones, ...cambios]); })
      .catch(() => {});

    return () => { vigente = false; };
  }, [vehiculo.id]);

  const cambiar = (indice, campo, valor) => {
    setEslabones((actuales) => actuales.map((e, i) => (i === indice ? { ...e, [campo]: valor } : e)));
  };

  const añadirEslabon = () => {
    setEslabones((actuales) => {
      // Quien recibio en la ultima cesion es quien entrega en la siguiente:
      // escribirlo a mano en cada fila es la forma mas facil de romper la cadena.
      const ultimo = ordenarCadena(actuales)[actuales.length - 1];

      return [...actuales, { ...ESLABON_VACIO, socio_anterior_id: ultimo?.socio_nuevo_id ?? '' }];
    });
  };

  const quitarEslabon = (indice) => {
    setEslabones((actuales) => actuales.filter((_, i) => i !== indice));
  };

  const crearHistorico = async (e) => {
    e.preventDefault();

    if (!isValidNombrePersona(nuevoHistorico.nombre.trim())) {
      showErrorToast('El nombre solo admite letras, espacios, apóstrofes y guiones (3 a 80).');
      return;
    }

    // La cedula es opcional aqui: no toda carpeta guarda copia de la del
    // cedente. Si se escribe, tiene que ser valida.
    if (nuevoHistorico.cedula.trim() !== '' && !isValidCedulaEc(nuevoHistorico.cedula.trim())) {
      showErrorToast('Si escribes la cédula, debe ser una cédula ecuatoriana válida de 10 dígitos.');
      return;
    }

    setCreandoHistorico(true);

    try {
      const respuesta = await apiClient.post('/socios', {
        nombre: nuevoHistorico.nombre.trim(),
        cedula: nuevoHistorico.cedula.trim() || null,
        estado: 'Inactivo',
        historico: true,
      });

      const creado = respuesta.socio;
      setSocios((actuales) => [...actuales, creado]);

      // Entra directo en la fila desde la que se pidió, que es lo que el usuario
      // estaba intentando hacer.
      if (nuevoHistorico.destino) {
        cambiar(nuevoHistorico.destino.indice, nuevoHistorico.destino.campo, String(creado.id));
      }

      showSuccessToast(`${creado.nombre} quedó registrado para el historial.`);
      setNuevoHistorico(null);
    } catch (err) {
      showErrorToast(mensajeDeError(err, 'No se pudo registrar a esa persona.'));
    } finally {
      setCreandoHistorico(false);
    }
  };

  // El enlace que devuelve la API caduca a los 5 minutos; por eso se pide al
  // abrir y hay un boton para volver a pedirlo sin salir de la pantalla.
  const verDocumento = async (expedienteId) => {
    const acta = actas.find((a) => String(a.id) === String(expedienteId));

    if (!acta) return;

    setAbriendoDocumento(true);

    try {
      const { url } = await apiClient.get(`/expedientes/${acta.id}/download`);
      setDocumentoAbierto({ ...acta, url });
    } catch (err) {
      showErrorToast(mensajeDeError(err, 'No se pudo abrir el documento.'));
    } finally {
      setAbriendoDocumento(false);
    }
  };

  const guardar = async () => {
    setError('');

    if (problemas.length > 0) {
      setError('Revisa los avisos antes de guardar: la cadena todavía no se sostiene.');
      return;
    }

    const confirmado = await confirmDialog(
      `Se reemplazará el historial digitalizado de la unidad ${vehiculo.numero_vehiculo} por estas ${eslabones.length} cesión(es). Los traspasos registrados por el sistema no se tocan.`,
      { confirmText: 'Guardar historial' }
    );

    if (!confirmado) return;

    setGuardando(true);

    try {
      const respuesta = await apiClient.put(`/vehiculos/${vehiculo.id}/historial`, {
        traspasos: ordenarCadena(eslabones).map((e) => ({
          socio_anterior_id: e.socio_anterior_id === '' ? null : Number(e.socio_anterior_id),
          socio_nuevo_id: Number(e.socio_nuevo_id),
          fecha_traspaso: e.fecha_traspaso,
          numero_resolucion: e.numero_resolucion.trim() || null,
          sin_acta: e.sin_acta,
          expediente_id: e.sin_acta ? null : (e.expediente_id || null),
          observaciones: e.observaciones.trim() || null,
        })),
      });

      showSuccessToast(respuesta.message || 'Historial guardado.');
      onHistorialGuardado?.();
      onCerrar();
    } catch (err) {
      setError(mensajeDeError(err, 'No se pudo guardar el historial.'));
    } finally {
      setGuardando(false);
    }
  };

  // La cadena incluye los traspasos reales: la parte digitalizada tiene que
  // encajar con ellos, no solo consigo misma.
  const cadenaCompleta = [
    ...eslabones,
    ...inmutables.map((t) => ({
      socio_anterior_id: t.socio_anterior_id ?? '',
      socio_nuevo_id: t.socio_nuevo_id ?? '',
      fecha_traspaso: t.fecha_traspaso ?? '',
    })),
  ];

  const problemas = cargando ? [] : problemasDeLaCadena(cadenaCompleta, socioActual?.id);
  const nombreDe = (id) => socios.find((s) => String(s.id) === String(id))?.nombre ?? '—';

  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-slate-900/50 p-4 backdrop-blur-sm sm:items-center">
      <div className="w-full max-w-7xl overflow-hidden rounded-2xl bg-white shadow-2xl">
        <div className="flex items-center justify-between border-b border-slate-100 px-6 py-4">
          <div>
            <h3 className="flex items-center text-lg font-bold text-slate-800">
              <History className="mr-2 h-5 w-5 text-yellow-500" />
              Cesiones anteriores de la unidad {vehiculo.numero_vehiculo}
            </h3>
            <p className="mt-0.5 text-sm text-slate-500">
              Transcribe las cartas de cesión de la carpeta. Hoy pertenece a{' '}
              <span className="font-semibold text-slate-700">{socioActual?.nombre ?? '—'}</span>, y la cadena
              debe terminar en él.
            </p>
          </div>
          <button type="button" onClick={onCerrar} className="rounded-lg p-2 text-slate-400 hover:bg-slate-100 hover:text-slate-700">
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="flex max-h-[calc(100vh-12rem)] flex-col lg:flex-row">
        <div className="flex-1 overflow-y-auto px-6 py-5">
          {cargando ? (
            <div className="py-10 text-center text-slate-500">
              <Loader2 className="mx-auto mb-2 h-6 w-6 animate-spin text-yellow-500" />
              Cargando historial…
            </div>
          ) : (
            <>
              <div className="mb-4 rounded-2xl border border-slate-200 bg-slate-50 p-4 text-sm text-slate-600">
                <p className="font-semibold text-slate-700">El número de cupo identifica el puesto, no al socio.</p>
                <p className="mt-1">
                  Una unidad puede haber pasado por varias manos. Escribe una fila por cada carta de cesión,
                  de la más antigua a la más reciente; el sistema las ordena por fecha.
                </p>
              </div>

              {error && (
                <p className="mb-4 rounded-lg bg-red-50 px-3 py-2 text-sm font-semibold text-red-700">{error}</p>
              )}

              {problemas.length > 0 ? (
                <div className="mb-4 rounded-2xl border border-amber-200 bg-amber-50 p-4">
                  <p className="flex items-center text-sm font-bold text-amber-800">
                    <AlertTriangle className="mr-2 h-4 w-4" />
                    La cadena todavía no se sostiene
                  </p>
                  <ul className="mt-2 list-disc space-y-1 pl-6 text-sm text-amber-700">
                    {problemas.map((p) => <li key={p}>{p}</li>)}
                  </ul>
                </div>
              ) : eslabones.length > 0 && (
                <p className="mb-4 flex items-center rounded-2xl border border-green-200 bg-green-50 px-4 py-3 text-sm font-semibold text-green-700">
                  <CheckCircle2 className="mr-2 h-4 w-4" />
                  La cadena encaja y termina en el dueño actual.
                </p>
              )}

              <ol className="space-y-3">
                {eslabones.map((eslabon, indice) => (
                  <li key={indice} aria-label={`Cesión ${indice + 1}`} className="rounded-2xl border border-slate-200 p-4">
                    <div className="mb-3 flex items-center justify-between">
                      <span className="text-xs font-bold uppercase tracking-wider text-slate-400">
                        Cesión {indice + 1}
                      </span>
                      <button
                        type="button"
                        onClick={() => quitarEslabon(indice)}
                        className="flex items-center rounded-lg px-2 py-1 text-xs font-semibold text-red-600 hover:bg-red-50"
                      >
                        <Trash2 className="mr-1 h-3.5 w-3.5" />
                        Quitar
                      </button>
                    </div>

                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                      <label className="text-xs font-bold uppercase tracking-wider text-slate-500">
                        Quién entrega
                        <div className="mt-1 flex gap-2">
                          <select
                            value={eslabon.socio_anterior_id}
                            onChange={(e) => cambiar(indice, 'socio_anterior_id', e.target.value)}
                            className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm font-normal normal-case text-slate-800 outline-none focus:ring-2 focus:ring-yellow-400"
                          >
                            <option value="">Nadie: primer dueño del cupo</option>
                            {socios.map((s) => (
                              <option key={s.id} value={s.id}>{s.nombre}{s.cedula ? ` (C.I: ${s.cedula})` : ''}</option>
                            ))}
                          </select>
                          <button
                            type="button"
                            title="Registrar a una persona que no está en la lista"
                            onClick={() => setNuevoHistorico({ nombre: '', cedula: '', destino: { indice, campo: 'socio_anterior_id' } })}
                            className="shrink-0 rounded-xl border border-slate-200 px-2.5 text-slate-500 hover:bg-slate-50 hover:text-slate-700"
                          >
                            <UserPlus className="h-4 w-4" />
                          </button>
                        </div>
                      </label>

                      <label className="text-xs font-bold uppercase tracking-wider text-slate-500">
                        Quién recibe
                        <div className="mt-1 flex gap-2">
                          <select
                            value={eslabon.socio_nuevo_id}
                            onChange={(e) => cambiar(indice, 'socio_nuevo_id', e.target.value)}
                            className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm font-normal normal-case text-slate-800 outline-none focus:ring-2 focus:ring-yellow-400"
                          >
                            <option value="">Selecciona…</option>
                            {socios.map((s) => (
                              <option key={s.id} value={s.id}>{s.nombre}{s.cedula ? ` (C.I: ${s.cedula})` : ''}</option>
                            ))}
                          </select>
                          <button
                            type="button"
                            title="Registrar a una persona que no está en la lista"
                            onClick={() => setNuevoHistorico({ nombre: '', cedula: '', destino: { indice, campo: 'socio_nuevo_id' } })}
                            className="shrink-0 rounded-xl border border-slate-200 px-2.5 text-slate-500 hover:bg-slate-50 hover:text-slate-700"
                          >
                            <UserPlus className="h-4 w-4" />
                          </button>
                        </div>
                      </label>

                      <label className="text-xs font-bold uppercase tracking-wider text-slate-500">
                        Fecha del acta
                        <input
                          type="date"
                          max={hoyLocal()}
                          value={eslabon.fecha_traspaso}
                          onChange={(e) => cambiar(indice, 'fecha_traspaso', e.target.value)}
                          className="mt-1 w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm font-normal normal-case text-slate-800 outline-none focus:ring-2 focus:ring-yellow-400"
                        />
                      </label>

                      <label className="text-xs font-bold uppercase tracking-wider text-slate-500">
                        N° de resolución
                        <input
                          type="text"
                          maxLength={60}
                          placeholder="Opcional"
                          value={eslabon.numero_resolucion}
                          onChange={(e) => cambiar(indice, 'numero_resolucion', limitText(e.target.value, 60))}
                          className="mt-1 w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm font-normal normal-case text-slate-800 outline-none focus:ring-2 focus:ring-yellow-400"
                        />
                      </label>

                      <label className="text-xs font-bold uppercase tracking-wider text-slate-500">
                        Carta de cesión
                        {eslabon.sin_acta ? (
                          <p className="mt-1 rounded-xl bg-amber-50 px-3 py-2 text-xs font-normal normal-case text-amber-700">
                            Quedará como una cesión sin respaldo digitalizado.
                          </p>
                        ) : (
                          <div className="mt-1 flex gap-2">
                            <select
                              value={eslabon.expediente_id}
                              onChange={(e) => cambiar(indice, 'expediente_id', e.target.value)}
                              className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm font-normal normal-case text-slate-800 outline-none focus:ring-2 focus:ring-yellow-400"
                            >
                              <option value="">-- Selecciona el documento --</option>
                              {actas
                                .filter((a) => [eslabon.socio_anterior_id, eslabon.socio_nuevo_id]
                                  .map(String).includes(String(a.socio_id)))
                                .map((a) => (
                                  <option key={a.id} value={a.id}>{a.nombre_documento}</option>
                                ))}
                            </select>
                            <button
                              type="button"
                              disabled={!eslabon.expediente_id}
                              title="Leer esta carta mientras transcribes"
                              onClick={() => verDocumento(eslabon.expediente_id)}
                              className="shrink-0 rounded-xl border border-slate-200 px-2.5 text-slate-500 hover:bg-slate-50 hover:text-slate-700 disabled:opacity-40"
                            >
                              <Eye className="h-4 w-4" />
                            </button>
                          </div>
                        )}
                        <span className="mt-1 flex items-center gap-2 text-[11px] font-normal normal-case text-slate-500">
                          <input
                            type="checkbox"
                            checked={eslabon.sin_acta}
                            onChange={(e) => {
                              cambiar(indice, 'sin_acta', e.target.checked);
                              cambiar(indice, 'expediente_id', '');
                            }}
                            className="h-3.5 w-3.5 rounded border-slate-300"
                          />
                          No está digitalizada
                        </span>
                      </label>

                      <label className="text-xs font-bold uppercase tracking-wider text-slate-500">
                        Observaciones
                        <input
                          type="text"
                          maxLength={500}
                          placeholder={eslabon.sin_acta ? '¿Por qué no hay acta?' : 'Opcional'}
                          value={eslabon.observaciones}
                          onChange={(e) => cambiar(indice, 'observaciones', limitText(e.target.value, 500))}
                          className="mt-1 w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm font-normal normal-case text-slate-800 outline-none focus:ring-2 focus:ring-yellow-400"
                        />
                      </label>
                    </div>

                    {eslabon.socio_nuevo_id && (
                      <p className="mt-3 text-xs text-slate-500">
                        {eslabon.socio_anterior_id
                          ? <>De <strong>{nombreDe(eslabon.socio_anterior_id)}</strong> a <strong>{nombreDe(eslabon.socio_nuevo_id)}</strong></>
                          : <>Primer dueño del cupo: <strong>{nombreDe(eslabon.socio_nuevo_id)}</strong></>}
                      </p>
                    )}
                  </li>
                ))}
              </ol>

              <button
                type="button"
                onClick={añadirEslabon}
                className="mt-3 flex w-full items-center justify-center rounded-xl border-2 border-dashed border-slate-200 px-4 py-3 text-sm font-bold text-slate-500 hover:border-yellow-400 hover:text-slate-700"
              >
                <Plus className="mr-2 h-4 w-4" />
                Añadir una cesión
              </button>

              {inmutables.length > 0 && (
                <div className="mt-6">
                  <p className="mb-2 flex items-center text-sm font-bold text-slate-700">
                    <Lock className="mr-2 h-4 w-4 text-slate-400" />
                    Traspasos registrados por el sistema
                  </p>
                  <p className="mb-3 text-xs text-slate-500">
                    Ocurrieron con el sistema ya en marcha, así que no se editan. La cadena que escribas
                    arriba tiene que encajar con ellos.
                  </p>
                  <ul className="space-y-2">
                    {inmutables.map((t) => (
                      <li key={t.id} className="rounded-xl border border-slate-200 bg-slate-50 px-4 py-3 text-sm">
                        <span className="font-semibold text-slate-700">
                          {t.socio_anterior
                            ? `De ${t.socio_anterior.nombre} a ${t.socio_nuevo?.nombre}`
                            : `Asignación a ${t.socio_nuevo?.nombre}`}
                        </span>
                        <span className="ml-2 text-xs text-slate-500">{t.fecha_traspaso}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </>
          )}
        </div>

        {/* El documento, al lado de lo que se esta escribiendo. */}
        <aside className="w-full shrink-0 border-t border-slate-200 bg-slate-50 lg:w-[460px] lg:border-l lg:border-t-0">
          <div className="flex items-center justify-between border-b border-slate-200 px-4 py-3">
            <p className="flex items-center text-sm font-bold text-slate-700">
              <FileText className="mr-2 h-4 w-4 text-yellow-500" />
              {documentoAbierto ? documentoAbierto.nombre_documento : 'Carta de cesión'}
            </p>
            {documentoAbierto && (
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  title="El enlace caduca a los 5 minutos: vuelve a pedirlo"
                  onClick={() => verDocumento(documentoAbierto.id)}
                  className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-200 hover:text-slate-700"
                >
                  <RefreshCw className="h-4 w-4" />
                </button>
                <a
                  href={documentoAbierto.url}
                  target="_blank"
                  rel="noreferrer"
                  title="Abrir en una pestaña nueva"
                  className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-200 hover:text-slate-700"
                >
                  <ExternalLink className="h-4 w-4" />
                </a>
                <button
                  type="button"
                  title="Cerrar el documento"
                  onClick={() => setDocumentoAbierto(null)}
                  className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-200 hover:text-slate-700"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            )}
          </div>

          <div className="h-[380px] lg:h-[calc(100vh-15rem)]">
            {abriendoDocumento ? (
              <div className="flex h-full flex-col items-center justify-center text-sm text-slate-500">
                <Loader2 className="mb-2 h-6 w-6 animate-spin text-yellow-500" />
                Abriendo el documento…
              </div>
            ) : !documentoAbierto ? (
              <div className="flex h-full flex-col items-center justify-center px-6 text-center text-sm text-slate-500">
                <FileText className="mb-3 h-10 w-10 text-slate-300" />
                <p className="font-semibold text-slate-600">Aquí se verá la carta de cesión.</p>
                <p className="mt-1">
                  Pulsa el ojo junto a cualquier fila que tenga un documento seleccionado para leerlo
                  mientras transcribes.
                </p>
                {actas.length > 0 && (
                  <select
                    value=""
                    onChange={(e) => e.target.value && verDocumento(e.target.value)}
                    className="mt-4 w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm text-slate-700 outline-none focus:ring-2 focus:ring-yellow-400"
                  >
                    <option value="">O elige uno de la lista…</option>
                    {actas.map((a) => (
                      <option key={a.id} value={a.id}>{a.nombre_documento}</option>
                    ))}
                  </select>
                )}
              </div>
            ) : /^(jpg|jpeg|png)$/i.test(documentoAbierto.tipo_documento || '') ? (
              <div className="h-full overflow-auto bg-slate-100 p-2">
                <img src={documentoAbierto.url} alt={documentoAbierto.nombre_documento} className="w-full" />
              </div>
            ) : (
              <iframe
                src={documentoAbierto.url}
                title={documentoAbierto.nombre_documento}
                className="h-full w-full border-0 bg-slate-100"
              />
            )}
          </div>
        </aside>
        </div>

        <div className="flex flex-col gap-2 border-t border-slate-100 px-6 py-4 sm:flex-row sm:justify-end">
          <button
            type="button"
            onClick={onCerrar}
            className="rounded-xl border border-slate-200 px-4 py-2 font-bold text-slate-600 hover:bg-slate-50"
          >
            Cancelar
          </button>
          <button
            type="button"
            onClick={guardar}
            disabled={guardando || cargando || problemas.length > 0}
            className="flex items-center justify-center rounded-xl bg-slate-900 px-4 py-2 font-bold text-yellow-400 shadow-md hover:bg-slate-800 disabled:opacity-60"
          >
            {guardando ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Save className="mr-2 h-4 w-4" />}
            Guardar historial
          </button>
        </div>
      </div>

      {nuevoHistorico && (
        <div className="fixed inset-0 z-[60] flex items-center justify-center bg-slate-900/60 p-4">
          <form onSubmit={crearHistorico} className="w-full max-w-md rounded-2xl bg-white p-6 shadow-2xl">
            <h4 className="text-lg font-bold text-slate-800">Registrar a quien cedió el cupo</h4>
            <p className="mt-1 text-sm text-slate-500">
              Queda como socio histórico: aparecerá en el historial de cupos, pero no en el listado de
              socios, en los selectores ni en el cálculo de aportaciones.
            </p>

            <label className="mt-4 block text-xs font-bold uppercase tracking-wider text-slate-500">
              Nombre completo
              <input
                type="text"
                autoFocus
                maxLength={80}
                value={nuevoHistorico.nombre}
                onChange={(e) => setNuevoHistorico((n) => ({ ...n, nombre: limitText(e.target.value, 80) }))}
                className="mt-1 w-full rounded-xl border border-slate-200 px-3 py-2 text-sm font-normal normal-case text-slate-800 outline-none focus:ring-2 focus:ring-yellow-400"
              />
            </label>

            <label className="mt-3 block text-xs font-bold uppercase tracking-wider text-slate-500">
              Cédula <span className="font-normal normal-case text-slate-400">(opcional)</span>
              <input
                type="text"
                inputMode="numeric"
                maxLength={10}
                value={nuevoHistorico.cedula}
                onChange={(e) => setNuevoHistorico((n) => ({ ...n, cedula: onlyDigits(e.target.value, 10) }))}
                className="mt-1 w-full rounded-xl border border-slate-200 px-3 py-2 text-sm font-normal normal-case text-slate-800 outline-none focus:ring-2 focus:ring-yellow-400"
              />
            </label>

            {nuevoHistorico.cedula.trim() === '' && (
              <p className="mt-2 flex items-start gap-2 rounded-xl bg-amber-50 p-3 text-xs text-amber-800">
                <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                <span>
                  Sin cédula, el sistema no puede reconocer a esta persona si vuelve a aparecer en otra
                  carpeta: quedarían dos fichas distintas. Si la carta de cesión menciona el número,
                  escríbelo aunque no haya copia escaneada.
                </span>
              </p>
            )}

            <div className="mt-5 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setNuevoHistorico(null)}
                className="rounded-xl border border-slate-200 px-4 py-2 font-bold text-slate-600 hover:bg-slate-50"
              >
                Cancelar
              </button>
              <button
                type="submit"
                disabled={creandoHistorico}
                className="flex items-center rounded-xl bg-slate-900 px-4 py-2 font-bold text-yellow-400 hover:bg-slate-800 disabled:opacity-60"
              >
                {creandoHistorico ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <UserPlus className="mr-2 h-4 w-4" />}
                Registrar
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};

export default HistorialDelCupo;
