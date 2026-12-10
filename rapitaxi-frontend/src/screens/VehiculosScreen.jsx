import { useCallback, useState, useEffect, useRef } from 'react';
import { Link } from 'react-router-dom';
import { ArrowRightLeft, History, Search, Edit, Trash2, Loader2, AlertCircle, X, Save, Plus } from 'lucide-react';
import { API_URL } from '../apiConfig';
import Paginacion from '../components/Paginacion';
import ColumnaOrdenable from '../components/ColumnaOrdenable';
import TraspasoDeCupo from '../components/TraspasoDeCupo';
import HistorialDelCupo from '../components/HistorialDelCupo';
import { useAuth } from '../features/auth/AuthContext';
import { showErrorToast, showSuccessToast } from '../utils/feedback';
import { apiClient } from '../lib/apiClient';
import { confirmDialog } from '../utils/confirmDialog';
import { formatPlate, formatUnitNumber, limitText, onlyDigits } from '../utils/inputFormatters';
import { hoyLocal } from '../utils/fechas';

// Igual a como la ANT/GAD clasifica "TIPO" en la resolucion de habilitacion.
const TIPOS_VEHICULO = ['Sedán', 'Hatchback', 'SUV', 'Station Wagon', 'Furgoneta', 'Pickup', 'Van'];
// La matricula abrevia la tecnologia del motor, y una abreviatura es una
// trampa: GAS es gasolina, no gas. Se muestra al lado de cada opcion para que
// quien transcribe no tenga que acordarse.
const COMBUSTIBLES = ['Gasolina', 'Diesel', 'GLP', 'Eléctrico', 'Híbrido'];
const ABREVIATURA_EN_MATRICULA = {
  Gasolina: 'GAS',
  Diesel: 'DIE / DIESEL',
  GLP: 'MET / GAS MET',
  'Eléctrico': 'ELE',
  'Híbrido': 'HÍBRIDO',
};
// De la matricula y la habilitacion solo se transcriben las fechas. Lo demas que
// traen esos papeles (chasis, motor, clase, cilindraje, pasajeros, disco,
// capacidad de carga, segundo color, propietario y numero de resolucion) se
// escribia y no lo leia nadie: para dejar constancia de esos datos esta el PDF
// subido al expediente, que ademas es la prueba.
//
// Las fechas son otra cosa: mueven el estado de vigencia de la flota, los avisos
// de vencimiento y el plan de mantenimiento.
const PAPELES_VACIOS = {
  color: '',
  fecha_matricula: '', fecha_caducidad_matricula: '',
  fecha_resolucion_habilitacion: '', fecha_caducidad_habilitacion: '',
};
const CAMPOS_MATRICULA = [
  { nombre: 'color', etiqueta: 'Color', maxLength: 30 },
  { nombre: 'fecha_matricula', etiqueta: 'Fecha de matrícula', type: 'date', max: () => hoyLocal() },
  { nombre: 'fecha_caducidad_matricula', etiqueta: 'Caducidad de matrícula', type: 'date' },
];
const CAMPOS_HABILITACION = [
  { nombre: 'fecha_resolucion_habilitacion', etiqueta: 'Fecha de resolución', type: 'date', max: () => hoyLocal() },
  { nombre: 'fecha_caducidad_habilitacion', etiqueta: 'Caducidad de habilitación', type: 'date' },
];
const estiloVigencia = (estado) => estado === 'Vencida' ? 'text-red-700 bg-red-50' : estado === 'Por vencer' ? 'text-amber-700 bg-amber-50' : estado === 'Vigente' ? 'text-green-700 bg-green-50' : 'text-slate-600 bg-slate-100';

const VehiculosScreen = () => {
  const [vehiculos, setVehiculos] = useState([]);
  const [socios, setSocios] = useState([]); // Para el selector
  const [cupos, setCupos] = useState([]);
  const cupoDeEnlaceAbierto = useRef(false);
  const solicitudVehiculos = useRef(0);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState('');
  const [searchTerm, setSearchTerm] = useState('');
  const [searchDebounced, setSearchDebounced] = useState('');

  const [isModalOpen, setIsModalOpen] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [formError, setFormError] = useState('');
  const [editingId, setEditingId] = useState(null);

  const [formData, setFormData] = useState({
    cupo_id: '',
    socio_id: '',
    numero_vehiculo: '',
    placa: '',
    ramv: '',
    marca: '',
    tipo_vehiculo: TIPOS_VEHICULO[0],
    combustible: COMBUSTIBLES[0],
    anio_fabricacion: '',
    fecha_ingreso: '',
    ...PAPELES_VACIOS,
  });

  // El servidor pagina y ordena la flota.
  // La unidad cuyo historial de traspasos se esta viendo.
  const [unidadEnTraspaso, setUnidadEnTraspaso] = useState(null);

  // La unidad cuyas cesiones anteriores se estan transcribiendo. Reescribir el
  // historial digitalizado borra filas, asi que la API solo se lo permite al
  // admin: el boton no se le ofrece a nadie mas.
  const { role } = useAuth();
  const [unidadEnHistorial, setUnidadEnHistorial] = useState(null);

  const [pagina, setPagina] = useState(1);
  const [porPagina, setPorPagina] = useState(25);
  const [meta, setMeta] = useState(null);
  const [orden, setOrden] = useState({ campo: 'id', direccion: 'desc' });

  const fetchData = useCallback(async (sigueVigente = () => true) => {
    const solicitud = ++solicitudVehiculos.current;
    setIsLoading(true);
    setError('');
    try {
      const params = new URLSearchParams({
        page: String(pagina),
        per_page: String(porPagina),
        sort: orden.campo,
        dir: orden.direccion,
      });
      if (searchDebounced.trim()) params.set('search', searchDebounced.trim());

      const { data, ...paginacion } = await apiClient.get(`/vehiculos?${params}`, { cacheMs: 10_000 });
      if (solicitud !== solicitudVehiculos.current || !sigueVigente()) return;
      setVehiculos(data);
      setMeta(paginacion);
    } catch {
      if (solicitud === solicitudVehiculos.current && sigueVigente()) setError('Error de conexión.');
    } finally {
      if (solicitud === solicitudVehiculos.current && sigueVigente()) setIsLoading(false);
    }
  }, [pagina, porPagina, orden, searchDebounced]);

  // Los selectores no dependen de la pagina ni del orden de la tabla.
  const fetchCatalogos = useCallback(async () => {
    try {
      const [listaSocios, listaCupos] = await Promise.all([
        apiClient.get('/socios?select=1', { cacheMs: 60_000 }),
        apiClient.get('/cupos?select=1', { cacheMs: 60_000 }),
      ]);
      setSocios(listaSocios);
      setCupos(listaCupos);
      const cupoId = new URLSearchParams(window.location.search).get('cupo_id');
      if (cupoId && !cupoDeEnlaceAbierto.current) {
        cupoDeEnlaceAbierto.current = true;
        const elegido = listaCupos.find((c) => String(c.id) === cupoId && !c.vehiculo);
        if (elegido) {
          setFormData({ cupo_id: String(elegido.id), socio_id: String(elegido.socio_id), numero_vehiculo: elegido.numero,
            placa: '', ramv: '', marca: '', tipo_vehiculo: TIPOS_VEHICULO[0], combustible: COMBUSTIBLES[0],
            anio_fabricacion: '', fecha_ingreso: '', ...PAPELES_VACIOS });
          setEditingId(null);
          setFormError('');
          setIsModalOpen(true);
        }
      }
    } catch { setError('Error al cargar los socios y cupos disponibles.'); }
  }, []);

  useEffect(() => {
    const tarea = setTimeout(() => setSearchDebounced(searchTerm), searchTerm ? 400 : 0);
    return () => clearTimeout(tarea);
  }, [searchTerm]);
  useEffect(() => {
    let vigente = true;
    fetchData(() => vigente);
    return () => { vigente = false; };
  }, [fetchData]);
  useEffect(() => {
    const tarea = setTimeout(fetchCatalogos, 0);
    return () => clearTimeout(tarea);
  }, [fetchCatalogos]);
  const refrescarDespuesDeTraspaso = () => { fetchData(); fetchCatalogos(); };

  // Reordenar o cambiar el tamaño de pagina vuelve al principio.
  const handleOrdenar = (nuevo) => { setOrden(nuevo); setPagina(1); };
  const handleTamano = (n) => { setPorPagina(n); setPagina(1); };

  const handleInputChange = (e) => {
    const { name, value } = e.target;
    const formatters = {
      numero_vehiculo: formatUnitNumber,
      placa: formatPlate,
      ramv: (v) => limitText(v.toUpperCase().replace(/[^A-Z0-9-]/g, ''), 20),
      marca: (input) => limitText(input, 50),
      anio_fabricacion: (input) => onlyDigits(input, 4),
    };
    setFormData({ ...formData, [name]: formatters[name] ? formatters[name](value) : value });
  };

  const cuposDisponiblesDelSocio = cupos.filter((cupo) => !cupo.vehiculo
    && String(cupo.socio_id) === String(formData.socio_id));

  const seleccionarSocio = (e) => {
    const socioId = e.target.value;
    const disponibles = cupos.filter((cupo) => !cupo.vehiculo
      && String(cupo.socio_id) === socioId);
    const unico = disponibles.length === 1 ? disponibles[0] : null;
    setFormData((actual) => ({ ...actual, socio_id: socioId,
      cupo_id: unico ? String(unico.id) : '', numero_vehiculo: unico?.numero ?? '', fecha_ingreso: '' }));
    setFormError('');
  };

  const openCreateModal = () => {
    setFormData({ cupo_id: '', socio_id: '', numero_vehiculo: '', placa: '', ramv: '', marca: '', tipo_vehiculo: TIPOS_VEHICULO[0], combustible: COMBUSTIBLES[0], anio_fabricacion: '', fecha_ingreso: '', ...PAPELES_VACIOS });
    setEditingId(null);
    setFormError('');
    setIsModalOpen(true);
  };

  const openEditModal = (v) => {
    setFormData({
      cupo_id: v.cupo_id ?? '',
      socio_id: v.socio_id,
      numero_vehiculo: v.numero_vehiculo,
      placa: v.placa ?? '',
      ramv: v.ramv ?? '',
      marca: v.marca,
      tipo_vehiculo: v.tipo_vehiculo,
      combustible: v.combustible,
      anio_fabricacion: v.anio_fabricacion,
      // No se edita: el campo solo aparece al dar de alta. Va aqui para que el
      // formulario no pase de controlado a no controlado al abrirlo.
      fecha_ingreso: '',
      ...Object.fromEntries(Object.keys(PAPELES_VACIOS).map((campo) => [campo, v[campo] ?? ''])),
    });
    setEditingId(v.id);
    setFormError('');
    setIsModalOpen(true);
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    setIsSubmitting(true);
    setFormError('');

    if (editingId === null && cuposDisponiblesDelSocio.length > 0 && !formData.cupo_id) {
      setFormError('Selecciona el cupo de este socio antes de registrar el vehículo.');
      setIsSubmitting(false);
      return;
    }

    if (!formData.placa.trim() && !formData.ramv.trim()) {
      setFormError('Escribe la placa o, si la unidad todavía no está matriculada, su RAMV.');
      setIsSubmitting(false);
      return;
    }

    const isEditing = editingId !== null;
    const url = isEditing ? `${API_URL}/vehiculos/${editingId}` : `${API_URL}/vehiculos`;
    const method = isEditing ? 'PUT' : 'POST';

    try {
      const token = localStorage.getItem('auth_token');
      const response = await fetch(url, {
        method,
        headers: { 'Content-Type': 'application/json', 'Accept': 'application/json', 'Authorization': `Bearer ${token}` },
        body: JSON.stringify(formData)
      });

      const data = await response.json();

      if (response.ok) {
        apiClient.invalidateCache();
        if (isEditing) {
          setVehiculos(vehiculos.map(v => v.id === editingId ? data.vehiculo : v));
          showSuccessToast('Vehiculo actualizado exitosamente.');
        } else {
          setVehiculos([data.vehiculo, ...vehiculos]);
          setCupos((actuales) => actuales.map((cupo) => String(cupo.id) === String(data.vehiculo.cupo_id)
            ? { ...cupo, vehiculo: { id: data.vehiculo.id } } : cupo));
          showSuccessToast('Vehiculo registrado exitosamente.');
          window.dispatchEvent(new Event('notificacion_creada'));
        }
        setIsModalOpen(false);
      } else {
        setFormError(data.message || 'Error al guardar el vehículo.');
      }
    } catch { setFormError('Error de conexión.'); }
    finally { setIsSubmitting(false); }
  };

  const handleDelete = async (id) => {
    if (!(await confirmDialog('¿Eliminar este vehículo del sistema?'))) return;
    try {
      const token = localStorage.getItem('auth_token');
      const response = await fetch(`${API_URL}/vehiculos/${id}`, {
        method: 'DELETE',
        headers: { 'Authorization': `Bearer ${token}` }
      });
      if (response.ok) {
        apiClient.invalidateCache();
        setVehiculos(vehiculos.filter(v => v.id !== id));
        setCupos((actuales) => actuales.map((cupo) => cupo.vehiculo?.id === id
          ? { ...cupo, vehiculo: null } : cupo));
        showSuccessToast('Vehiculo eliminado exitosamente.');
      }
    } catch { showErrorToast('Error al eliminar.'); }
  };

  return (
    <div className="p-4 sm:p-6 lg:p-10 relative">
      <div className="flex flex-col md:flex-row md:items-center justify-between mb-8">
        <div>
          <h2 className="text-2xl sm:text-3xl font-bold text-slate-800">Parque Automotor</h2>
          <p className="text-slate-500 mt-1">Gestión de unidades, placas y especificaciones técnicas de la flota.</p>
        </div>
        <div className="mt-4 md:mt-0 flex w-full flex-col gap-3 sm:w-auto sm:flex-row sm:items-center">
          <div className="relative w-full sm:w-auto">
            <Search className="w-5 h-5 text-slate-400 absolute left-3 top-1/2 transform -translate-y-1/2" />
            <input 
              type="text" value={searchTerm} onChange={(e) => { ++solicitudVehiculos.current; setIsLoading(true); setSearchTerm(e.target.value); setPagina(1); }}
              placeholder="Buscar unidad, placa o socio..." 
              className="w-full sm:w-72 pl-10 pr-4 py-2 border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-yellow-400 bg-white"
            />
          </div>
          <button onClick={openCreateModal} className="w-full sm:w-auto bg-slate-900 text-yellow-400 px-4 py-2 rounded-xl font-bold flex items-center justify-center hover:bg-slate-800 transition-colors shadow-md">
            <Plus className="w-5 h-5 mr-2" /> Agregar Vehículo
          </button>
        </div>
      </div>

      {error && (
        <div className="mb-6 bg-red-50 text-red-700 p-4 rounded-xl flex items-center">
          <AlertCircle className="w-5 h-5 mr-3" /> {error}
        </div>
      )}

      <div className="bg-white rounded-2xl shadow-sm border border-slate-100 overflow-hidden">
        {isLoading && vehiculos.length > 0 && (
          <div role="status" className="border-b border-amber-100 bg-amber-50 px-4 py-2 text-xs font-medium text-amber-800">
            Actualizando vehículos...
          </div>
        )}
        <div className="overflow-x-auto">
          <table className="w-full min-w-[700px] text-left border-collapse">
            <thead>
              <tr className="bg-slate-50 border-b border-slate-100 text-slate-500 text-xs uppercase font-semibold">
                <ColumnaOrdenable campo="numero_vehiculo" orden={orden} onOrdenar={handleOrdenar}>N° Unidad</ColumnaOrdenable>
                <ColumnaOrdenable campo="placa" orden={orden} onOrdenar={handleOrdenar}>Placa</ColumnaOrdenable>
                <th className="p-4">Propietario / Socio</th>
                <ColumnaOrdenable campo="marca" orden={orden} onOrdenar={handleOrdenar}>Detalles del Auto</ColumnaOrdenable>
                <th className="p-4 text-center">Acciones</th>
              </tr>
            </thead>
            <tbody className={`divide-y divide-slate-100 text-sm ${isLoading && vehiculos.length > 0 ? 'pointer-events-none opacity-60' : ''}`}>
              {isLoading && vehiculos.length === 0 ? (
                <tr><td colSpan="5" className="p-8 text-center text-slate-500"><Loader2 className="w-8 h-8 animate-spin mx-auto mb-2 text-yellow-500" />Buscando flota...</td></tr>
              ) : vehiculos.length === 0 ? (
                <tr><td colSpan="5" className="p-8 text-center text-slate-500">No se encontraron vehículos.</td></tr>
              ) : (
                vehiculos.map((v) => (
                  <tr key={v.id} className="hover:bg-slate-50 transition-colors">
                    <td className="p-4 font-bold text-slate-900 text-lg">{v.numero_vehiculo}</td>
                    <td className="p-4 font-mono font-bold text-slate-700 bg-yellow-50 rounded-lg inline-block mt-2 px-3 py-1 border border-yellow-200">{v.identificador ?? v.placa}</td>
                    <td className="p-4">
                      <div className="font-semibold text-slate-800">{v.socio?.nombre}</div>
                    </td>
                    <td className="p-4">
                      <div className="font-medium text-slate-700">{v.marca} · {v.tipo_vehiculo}</div>
                      <div className="text-xs text-slate-500">Año: {v.anio_fabricacion} | {v.combustible} | Color: {v.color || 'Amarillo'}</div>
                      <div className="flex flex-wrap gap-1 mt-1.5 text-[11px] font-semibold">
                        <span className={`rounded px-2 py-0.5 ${estiloVigencia(v.estado_matricula)}`}>Matrícula: {v.estado_matricula || 'Sin registrar'}</span>
                        <span className={`rounded px-2 py-0.5 ${estiloVigencia(v.estado_habilitacion)}`}>Habilitación: {v.estado_habilitacion || 'Sin registrar'}</span>
                      </div>
                    </td>
                    <td className="p-4 flex justify-center space-x-2">
                      <button onClick={() => setUnidadEnTraspaso(v)} title="Traspasos de esta unidad" className="p-2 text-slate-400 hover:text-yellow-600 hover:bg-yellow-50 rounded-lg"><ArrowRightLeft className="w-4 h-4" /></button>
                      {role === 'admin' && (
                        <button onClick={() => setUnidadEnHistorial(v)} title="Cargar las cesiones anteriores" className="p-2 text-slate-400 hover:text-slate-900 hover:bg-slate-100 rounded-lg"><History className="w-4 h-4" /></button>
                      )}
                      <button onClick={() => openEditModal(v)} aria-label={`Editar unidad ${v.numero_vehiculo}`} className="p-2 text-slate-400 hover:text-blue-600 hover:bg-blue-50 rounded-lg"><Edit className="w-4 h-4" /></button>
                      <button onClick={() => handleDelete(v.id)} className="p-2 text-slate-400 hover:text-red-600 hover:bg-red-50 rounded-lg"><Trash2 className="w-4 h-4" /></button>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
        <Paginacion meta={meta} onCambiarPagina={setPagina} onCambiarTamano={handleTamano} />
      </div>

      {/* MODAL DE VEHÍCULOS */}
      {isModalOpen && (
        <div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto p-4 sm:items-center bg-slate-900/50 backdrop-blur-sm">
          <div className="bg-white rounded-2xl shadow-2xl w-full max-w-2xl max-h-[calc(100vh-2rem)] overflow-hidden animate-in fade-in zoom-in duration-200">
            <div className="flex justify-between items-start p-4 pb-2 sm:p-6 sm:pb-2">
              <div>
                <h3 className="text-xl sm:text-2xl font-bold text-slate-900">{editingId ? 'Editar Vehículo' : 'Registrar Vehículo'}</h3>
                <p className="text-slate-500 mt-1">Asigne los datos del activo al socio correspondiente.</p>
                {!editingId && <p className="mt-1 text-sm text-blue-700">¿Aún no existe el auto? <Link to="/cupos" onClick={() => setIsModalOpen(false)} className="font-semibold underline">Registra solo el cupo</Link>.</p>}
              </div>
              <button onClick={() => setIsModalOpen(false)} className="text-slate-400 hover:text-slate-600 p-1"><X className="w-6 h-6" /></button>
            </div>

            <form onSubmit={handleSubmit} className="p-4 pt-4 sm:p-6 sm:pt-4 overflow-y-auto max-h-[calc(100vh-8rem)]">
              {formError && <div className="mb-4 bg-red-50 text-red-600 p-3 rounded-lg text-sm flex items-center"><AlertCircle className="w-4 h-4 mr-2" />{formError}</div>}

              <div className="space-y-4">
                {/* Selector de Socio */}
                <div>
                  <label className="block text-sm font-semibold text-slate-800 mb-1">Propietario / Socio Asignado</label>
                  <select name="socio_id" value={formData.socio_id} onChange={editingId ? handleInputChange : seleccionarSocio} disabled={Boolean(editingId)} required className="w-full px-4 py-3 bg-slate-50 border border-slate-200 rounded-xl focus:ring-2 focus:ring-yellow-400 disabled:opacity-60">
                    <option value="" disabled>-- Seleccione un socio --</option>
                    {socios.map(s => <option key={s.id} value={s.id}>{s.nombre} (C.I: {s.cedula || 'N/A'})</option>)}
                  </select>
                </div>

                {!editingId && formData.socio_id && (cuposDisponiblesDelSocio.length > 0 ? (
                  <label className="block text-sm font-semibold text-slate-800">Cupo del socio
                    <select value={formData.cupo_id} required onChange={(e) => {
                      const elegido = cuposDisponiblesDelSocio.find((cupo) => String(cupo.id) === e.target.value);
                      setFormData((actual) => ({ ...actual, cupo_id: e.target.value, numero_vehiculo: elegido?.numero ?? '' }));
                      setFormError('');
                    }} className="mt-1 w-full rounded-xl border border-slate-200 bg-slate-50 px-4 py-3">
                      <option value="" disabled>Selecciona un cupo sin vehículo</option>
                      {cuposDisponiblesDelSocio.map((cupo) => <option key={cupo.id} value={cupo.id}>{cupo.numero}</option>)}
                    </select>
                    <span className="mt-1 block text-xs font-normal text-slate-500">{cuposDisponiblesDelSocio.length === 1
                      ? 'Se seleccionó automáticamente el único cupo disponible.'
                      : 'Este socio tiene varios cupos disponibles. Elige el que corresponde al vehículo.'}</span>
                  </label>
                ) : <p className="text-sm text-slate-500">Este socio no tiene cupos sin vehículo. Al guardar, se creará un cupo con el número que indiques.</p>)}

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label className="block text-sm font-semibold text-slate-800 mb-1">N° de Unidad</label>
                    <input type="text" name="numero_vehiculo" value={formData.numero_vehiculo} onChange={handleInputChange} readOnly={Boolean(formData.cupo_id)} required maxLength="6" pattern="[0-9]{3}-[0-9]{2}" placeholder="Ej. 012-01" className="w-full px-4 py-3 bg-slate-50 border border-slate-200 rounded-xl focus:ring-2 focus:ring-yellow-400 font-bold text-slate-800 read-only:opacity-60" />
                  </div>
                  <div>
                    <label className="block text-sm font-semibold text-slate-800 mb-1">Placa</label>
                    <input type="text" name="placa" value={formData.placa} onChange={handleInputChange} maxLength="8" pattern="[A-Z]{3}-[0-9]{4}" placeholder="Ej. MBC-4650" className="w-full px-4 py-3 bg-slate-50 border border-slate-200 rounded-xl focus:ring-2 focus:ring-yellow-400 font-mono uppercase text-slate-800" />
                  </div>
                </div>

                {/* La resolucion de habilitacion encabeza esa casilla como
                    "PLACA O RAMV": una unidad recien comprada todavia no esta
                    matriculada y solo tiene RAMV. */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label className="block text-sm font-semibold text-slate-800 mb-1">
                      RAMV <span className="font-normal text-slate-400">(si aún no tiene placa)</span>
                    </label>
                    <input type="text" name="ramv" value={formData.ramv} onChange={handleInputChange} maxLength="20" placeholder="Ej. T03416489" className="w-full px-4 py-3 bg-slate-50 border border-slate-200 rounded-xl focus:ring-2 focus:ring-yellow-400 font-mono uppercase text-slate-800" />
                  </div>
                  <div className="flex items-end">
                    <p className="pb-3 text-xs text-slate-500">
                      Hace falta <strong>la placa o el RAMV</strong>, no las dos. Un vehículo sin
                      matricular se identifica por su RAMV hasta que reciba la placa.
                    </p>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label className="block text-sm font-semibold text-slate-800 mb-1">Marca</label>
                    <input type="text" name="marca" value={formData.marca} onChange={handleInputChange} required maxLength="50" placeholder="Ej. Chevrolet" className="w-full px-4 py-3 bg-slate-50 border border-slate-200 rounded-xl focus:ring-2 focus:ring-yellow-400" />
                  </div>
                  <div>
                    <label className="block text-sm font-semibold text-slate-800 mb-1">Tipo de Vehículo</label>
                    <select name="tipo_vehiculo" value={formData.tipo_vehiculo} onChange={handleInputChange} required className="w-full px-4 py-3 bg-slate-50 border border-slate-200 rounded-xl focus:ring-2 focus:ring-yellow-400">
                      {TIPOS_VEHICULO.map((t) => <option key={t} value={t}>{t}</option>)}
                    </select>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label className="block text-sm font-semibold text-slate-800 mb-1">Tipo de Combustible</label>
                    <select name="combustible" value={formData.combustible} onChange={handleInputChange} required className="w-full px-4 py-3 bg-slate-50 border border-slate-200 rounded-xl focus:ring-2 focus:ring-yellow-400">
                      {COMBUSTIBLES.map((c) => <option key={c} value={c}>{c} ({ABREVIATURA_EN_MATRICULA[c]})</option>)}
                    </select>
                  </div>
                  <div>
                    <label className="block text-sm font-semibold text-slate-800 mb-1">Año de Fabricación</label>
                    <input type="text" name="anio_fabricacion" value={formData.anio_fabricacion} onChange={handleInputChange} required inputMode="numeric" pattern="[0-9]{4}" maxLength="4" placeholder="Ej. 2018" className="w-full px-4 py-3 bg-slate-50 border border-slate-200 rounded-xl focus:ring-2 focus:ring-yellow-400" />
                  </div>
                  {editingId === null && !formData.cupo_id && (
                    <div>
                      <label className="block text-sm font-semibold text-slate-800 mb-1">
                        El socio la tiene desde <span className="font-normal text-slate-400">(opcional)</span>
                      </label>
                      <input type="date" name="fecha_ingreso" value={formData.fecha_ingreso} onChange={handleInputChange} max={hoyLocal()} className="w-full px-4 py-3 bg-slate-50 border border-slate-200 rounded-xl focus:ring-2 focus:ring-yellow-400" />
                      <p className="mt-1 text-xs text-slate-500">
                        La fecha de la última carta de cesión. Si se deja vacía, se toma hoy.
                      </p>
                    </div>
                  )}
                </div>

                <fieldset className="border-t border-slate-200 pt-4">
                  <legend className="text-sm font-bold text-slate-800">Datos de matrícula</legend>
                  <p className="text-xs text-slate-500 mb-3">Completa los datos disponibles en el documento. La caducidad puede estar vencida.</p>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    {CAMPOS_MATRICULA.map((campo) => (
                      <label key={campo.nombre} className="block text-sm font-semibold text-slate-800">
                        {campo.etiqueta}
                        <input name={campo.nombre} type={campo.type || 'text'} value={formData[campo.nombre]}
                          onChange={handleInputChange} maxLength={campo.maxLength} min={campo.min} max={typeof campo.max === 'function' ? campo.max() : campo.max}
                          className="mt-1 w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-lg focus:ring-2 focus:ring-yellow-400" />
                      </label>
                    ))}
                  </div>
                </fieldset>

                <fieldset className="border-t border-slate-200 pt-4">
                  <legend className="text-sm font-bold text-slate-800">Resolución de habilitación</legend>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    {CAMPOS_HABILITACION.map((campo) => (
                      <label key={campo.nombre} className="block text-sm font-semibold text-slate-800">
                        {campo.etiqueta}
                        <input name={campo.nombre} type={campo.type || 'text'} value={formData[campo.nombre]}
                          onChange={handleInputChange} maxLength={campo.maxLength} max={typeof campo.max === 'function' ? campo.max() : campo.max}
                          className="mt-1 w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-lg focus:ring-2 focus:ring-yellow-400" />
                      </label>
                    ))}
                  </div>
                </fieldset>
              </div>

              <div className="mt-6">
                <button type="submit" disabled={isSubmitting} className={`w-full py-4 rounded-xl font-bold text-lg flex items-center justify-center transition-colors ${isSubmitting ? 'bg-slate-200 text-slate-500' : 'bg-[#FFCC00] text-slate-900 hover:bg-yellow-500 shadow-md'}`}>
                  {isSubmitting ? <><Loader2 className="w-6 h-6 mr-2 animate-spin" /> Guardando...</> : <><Save className="w-5 h-5 mr-2" /> Guardar Vehículo</>}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {unidadEnTraspaso && (
        <TraspasoDeCupo
          vehiculo={unidadEnTraspaso}
          socios={socios}
          onCerrar={() => setUnidadEnTraspaso(null)}
          onTraspasoHecho={refrescarDespuesDeTraspaso}
        />
      )}

      {unidadEnHistorial && (
        <HistorialDelCupo
          vehiculo={unidadEnHistorial}
          onCerrar={() => setUnidadEnHistorial(null)}
          onHistorialGuardado={refrescarDespuesDeTraspaso}
        />
      )}
    </div>
  );
};

export default VehiculosScreen;
