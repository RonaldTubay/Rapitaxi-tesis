import { useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowRightLeft, CarFront, History, Plus, X } from 'lucide-react';
import { apiClient, ApiError } from '../lib/apiClient';
import { hoyLocal } from '../utils/fechas';
import { formatUnitNumber } from '../utils/inputFormatters';
import { showSuccessToast } from '../utils/feedback';
import Paginacion from '../components/Paginacion';

const mensajeError = (error) => error instanceof ApiError
  ? Object.values(error.data?.errors ?? {}).flat().join(' ') || error.data?.message || error.message
  : 'No se pudo conectar con el servidor.';

const CuposScreen = () => {
  const [cupos, setCupos] = useState([]);
  const [socios, setSocios] = useState([]);
  const [meta, setMeta] = useState(null);
  const [pagina, setPagina] = useState(1);
  const [porPagina, setPorPagina] = useState(25);
  const [busqueda, setBusqueda] = useState('');
  const [busquedaDebounced, setBusquedaDebounced] = useState('');
  const solicitudCupos = useRef(0);
  const [cargando, setCargando] = useState(true);
  const [error, setError] = useState('');
  const [modal, setModal] = useState(null);
  const [guardando, setGuardando] = useState(false);
  const [formError, setFormError] = useState('');
  const [nuevo, setNuevo] = useState({ numero: '', socio_id: '', fecha_asignacion: '' });
  const [traspaso, setTraspaso] = useState({ socio_nuevo_id: '', fecha_traspaso: hoyLocal(), expediente_id: '', sin_acta: true, observaciones: '' });
  const [actas, setActas] = useState([]);
  const [historial, setHistorial] = useState([]);

  const cargar = useCallback(async (sigueVigente = () => true) => {
    const solicitud = ++solicitudCupos.current;
    setCargando(true);
    try {
      const params = new URLSearchParams({ page: String(pagina), per_page: String(porPagina) });
      if (busquedaDebounced.trim()) params.set('search', busquedaDebounced.trim());
      const { data, ...paginacion } = await apiClient.get(`/cupos?${params}`, { cacheMs: 10_000 });
      if (solicitud !== solicitudCupos.current || !sigueVigente()) return;
      setCupos(data);
      setMeta(paginacion);
      setError('');
    } catch (err) {
      if (solicitud === solicitudCupos.current && sigueVigente()) setError(mensajeError(err));
    } finally {
      if (solicitud === solicitudCupos.current && sigueVigente()) setCargando(false);
    }
  }, [pagina, porPagina, busquedaDebounced]);

  useEffect(() => {
    const tarea = setTimeout(() => setBusquedaDebounced(busqueda), busqueda ? 400 : 0);
    return () => clearTimeout(tarea);
  }, [busqueda]);

  useEffect(() => {
    let vigente = true;
    const tarea = setTimeout(() => cargar(() => vigente), 0);
    return () => { vigente = false; clearTimeout(tarea); };
  }, [cargar]);
  useEffect(() => {
    apiClient.get('/socios?select=1', { cacheMs: 60_000 }).then(setSocios).catch(() => setError('No se pudo cargar la lista de socios.'));
  }, []);

  const abrirNuevo = () => {
    setNuevo({ numero: '', socio_id: '', fecha_asignacion: '' });
    setFormError('');
    setModal({ tipo: 'nuevo' });
  };

  const guardarCupo = async (e) => {
    e.preventDefault();
    setGuardando(true);
    setFormError('');
    try {
      await apiClient.post('/cupos', nuevo);
      showSuccessToast('Cupo registrado. Puedes vincular el vehículo cuando exista.');
      setModal(null);
      await cargar();
    } catch (err) {
      setFormError(mensajeError(err));
    } finally {
      setGuardando(false);
    }
  };

  const abrirTraspaso = async (cupo) => {
    setFormError('');
    setTraspaso({ socio_nuevo_id: '', fecha_traspaso: hoyLocal(), expediente_id: '', sin_acta: true, observaciones: '' });
    setActas([]);
    setModal({ tipo: 'traspaso', cupo });
    try {
      const [cesiones, cambios] = await Promise.all([
        apiClient.get('/expedientes?tipo=cesion'),
        apiClient.get('/expedientes?tipo=cambio_socio'),
      ]);
      setActas([...cesiones, ...cambios]);
    } catch {
      setFormError('No se pudieron cargar las actas. Puedes indicar por qué aún no están digitalizadas.');
    }
  };

  const guardarTraspaso = async (e) => {
    e.preventDefault();
    setGuardando(true);
    setFormError('');
    try {
      await apiClient.post(`/cupos/${modal.cupo.id}/traspasos`, {
        ...traspaso,
        expediente_id: traspaso.sin_acta ? null : traspaso.expediente_id,
      });
      showSuccessToast('Traspaso registrado.');
      setModal(null);
      await cargar();
    } catch (err) {
      setFormError(mensajeError(err));
    } finally {
      setGuardando(false);
    }
  };

  const abrirHistorial = async (cupo) => {
    setFormError('');
    setHistorial([]);
    setModal({ tipo: 'historial', cupo });
    try {
      const datos = await apiClient.get(`/cupos/${cupo.id}/traspasos`);
      setHistorial(datos.traspasos);
    } catch (err) {
      setFormError(mensajeError(err));
    }
  };

  const actasCandidatas = actas.filter((acta) => [modal?.cupo?.socio_id, Number(traspaso.socio_nuevo_id)].includes(Number(acta.socio_id)));

  return (
    <div className="p-4 sm:p-6 lg:p-10">
      <div className="mb-6 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-2xl font-bold text-slate-900">Cupos y puestos</h2>
          <p className="text-sm text-slate-500">Registra el número y su socio titular aunque todavía no tenga vehículo.</p>
        </div>
        <button onClick={abrirNuevo} className="flex items-center gap-2 rounded-xl bg-slate-900 px-4 py-3 font-bold text-yellow-400">
          <Plus className="h-5 w-5" /> Nuevo cupo
        </button>
      </div>
      <input aria-label="Buscar cupo o socio" value={busqueda} onChange={(e) => { ++solicitudCupos.current; setCargando(true); setBusqueda(e.target.value); setPagina(1); }}
        placeholder="Buscar cupo o socio..." className="mb-5 w-full max-w-sm rounded-xl border border-slate-200 bg-white px-4 py-3" />
      {error && <p className="mb-4 rounded-xl bg-red-50 p-3 text-red-700">{error}</p>}
      <div className="overflow-x-auto rounded-2xl border border-slate-100 bg-white shadow-sm">
        <table className="w-full min-w-[680px] text-left text-sm">
          <thead className="bg-slate-50 text-xs uppercase text-slate-500"><tr>
            <th className="p-4">Cupo</th><th className="p-4">Socio titular</th><th className="p-4">Vehículo</th><th className="p-4">Acciones</th>
          </tr></thead>
          <tbody>
            {cargando ? <tr><td colSpan="4" className="p-6 text-center">Cargando...</td></tr> : cupos.length === 0 ? (
              <tr><td colSpan="4" className="p-6 text-center text-slate-500">No se encontraron cupos.</td></tr>
            ) : cupos.map((cupo) => <tr key={cupo.id} className="border-t border-slate-100">
              <td className="p-4 font-bold">{cupo.numero}</td>
              <td className="p-4">{cupo.socio?.nombre}</td>
              <td className="p-4">{cupo.vehiculo ? `${cupo.vehiculo.placa || cupo.vehiculo.ramv} · ${cupo.vehiculo.marca}` : <span className="text-amber-700">Sin vehículo</span>}</td>
              <td className="p-4"><div className="flex flex-wrap gap-2">
                {!cupo.vehiculo && <Link to={`/vehiculos?cupo_id=${cupo.id}`} className="inline-flex items-center gap-1 rounded-lg bg-blue-50 px-2 py-1 text-blue-700"><CarFront className="h-4 w-4" /> Vincular vehículo</Link>}
                <button onClick={() => abrirTraspaso(cupo)} className="inline-flex items-center gap-1 rounded-lg bg-slate-100 px-2 py-1"><ArrowRightLeft className="h-4 w-4" /> Traspasar</button>
                <button onClick={() => abrirHistorial(cupo)} className="inline-flex items-center gap-1 rounded-lg bg-slate-100 px-2 py-1"><History className="h-4 w-4" /> Historial</button>
              </div></td>
            </tr>)}
          </tbody>
        </table>
        <Paginacion meta={meta} onCambiarPagina={(n) => { setCargando(true); setPagina(n); }} onCambiarTamano={(n) => { setCargando(true); setPorPagina(n); setPagina(1); }} />
      </div>

      {modal && <div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-slate-900/50 p-4 sm:items-center">
        <div className="w-full max-w-lg rounded-2xl bg-white p-5 shadow-xl">
          <div className="mb-4 flex items-start justify-between gap-3">
            <div><h3 className="text-xl font-bold text-slate-900">{modal.tipo === 'nuevo' ? 'Nuevo cupo' : modal.tipo === 'traspaso' ? `Traspasar cupo ${modal.cupo.numero}` : `Historial del cupo ${modal.cupo.numero}`}</h3>
              {modal.tipo === 'nuevo' && <p className="text-sm text-slate-500">El vehículo se puede añadir después.</p>}</div>
            <button aria-label="Cerrar" onClick={() => setModal(null)}><X className="h-5 w-5" /></button>
          </div>
          {formError && <p className="mb-3 rounded-lg bg-red-50 p-3 text-sm text-red-700">{formError}</p>}
          {modal.tipo === 'nuevo' && <form onSubmit={guardarCupo} className="space-y-4">
            <label className="block text-sm font-semibold">Número de cupo
              <input value={nuevo.numero} onChange={(e) => setNuevo({ ...nuevo, numero: formatUnitNumber(e.target.value) })} required pattern="[0-9]{3}-[0-9]{2}" maxLength="6" placeholder="012-44" className="mt-1 w-full rounded-xl border p-3" />
            </label>
            <label className="block text-sm font-semibold">Socio titular
              <select value={nuevo.socio_id} onChange={(e) => setNuevo({ ...nuevo, socio_id: e.target.value })} required className="mt-1 w-full rounded-xl border p-3">
                <option value="">Selecciona un socio</option>
                {socios.map((socio) => <option key={socio.id} value={socio.id}>{socio.nombre} · {socio.cedula}</option>)}
              </select>
            </label>
            <label className="block text-sm font-semibold">El socio lo tiene desde (opcional)
              <input type="date" max={hoyLocal()} value={nuevo.fecha_asignacion} onChange={(e) => setNuevo({ ...nuevo, fecha_asignacion: e.target.value })} className="mt-1 w-full rounded-xl border p-3" />
            </label>
            <button disabled={guardando} className="w-full rounded-xl bg-slate-900 p-3 font-bold text-yellow-400 disabled:opacity-50">Guardar cupo</button>
          </form>}
          {modal.tipo === 'traspaso' && <form onSubmit={guardarTraspaso} className="space-y-4">
            <p className="text-sm">Titular actual: <strong>{modal.cupo.socio?.nombre}</strong></p>
            <label className="block text-sm font-semibold">Socio que recibe el cupo
              <select required value={traspaso.socio_nuevo_id} onChange={(e) => setTraspaso({ ...traspaso, socio_nuevo_id: e.target.value, expediente_id: '' })} className="mt-1 w-full rounded-xl border p-3">
                <option value="">Selecciona un socio</option>
                {socios.filter((s) => s.id !== modal.cupo.socio_id).map((s) => <option key={s.id} value={s.id}>{s.nombre}</option>)}
              </select>
            </label>
            <label className="block text-sm font-semibold">Fecha del traspaso
              <input type="date" max={hoyLocal()} required value={traspaso.fecha_traspaso} onChange={(e) => setTraspaso({ ...traspaso, fecha_traspaso: e.target.value })} className="mt-1 w-full rounded-xl border p-3" />
            </label>
            <label className="block text-sm font-semibold">N.º de resolución (opcional)
              <input value={traspaso.numero_resolucion ?? ''} onChange={(e) => setTraspaso({ ...traspaso, numero_resolucion: e.target.value })} maxLength="60" className="mt-1 w-full rounded-xl border p-3" />
            </label>
            <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={traspaso.sin_acta} onChange={(e) => setTraspaso({ ...traspaso, sin_acta: e.target.checked, expediente_id: '' })} /> El acta aún no está digitalizada</label>
            {traspaso.sin_acta ? <label className="block text-sm font-semibold">Explica por qué falta el acta
              <textarea required value={traspaso.observaciones} onChange={(e) => setTraspaso({ ...traspaso, observaciones: e.target.value })} maxLength="500" className="mt-1 w-full rounded-xl border p-3" />
            </label> : <label className="block text-sm font-semibold">Acta de cesión o cambio de socio
              <select required value={traspaso.expediente_id} onChange={(e) => setTraspaso({ ...traspaso, expediente_id: e.target.value })} className="mt-1 w-full rounded-xl border p-3">
                <option value="">Selecciona un acta</option>
                {actasCandidatas.map((acta) => <option key={acta.id} value={acta.id}>{acta.nombre_documento}</option>)}
              </select>
            </label>}
            <button disabled={guardando} className="w-full rounded-xl bg-slate-900 p-3 font-bold text-yellow-400 disabled:opacity-50">Registrar traspaso</button>
          </form>}
          {modal.tipo === 'historial' && <div className="max-h-[60vh] space-y-3 overflow-y-auto">
            {historial.length === 0 ? <p className="text-sm text-slate-500">Sin traspasos registrados.</p> : historial.map((fila) => <div key={fila.id} className="rounded-xl border p-3 text-sm">
              <strong>{fila.socio_anterior?.nombre || 'Asignación inicial'} → {fila.socio_nuevo?.nombre}</strong>
              <p>{fila.fecha_traspaso} {fila.numero_resolucion ? `· Resolución ${fila.numero_resolucion}` : ''}</p>
              {fila.observaciones && <p className="text-slate-500">{fila.observaciones}</p>}
            </div>)}
          </div>}
        </div>
      </div>}
    </div>
  );
};

export default CuposScreen;
