import { useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { ArrowLeft, CheckCircle2, Eye, EyeOff, Loader2, Lock, Save } from 'lucide-react';
import { apiClient, ApiError } from '../../lib/apiClient';
import { limitText } from '../../utils/inputFormatters';
import { showSuccessToast } from '../../utils/feedback';

const MINIMO = 8;

/**
 * Elegir la contrasena nueva desde el enlace del correo.
 *
 * El token y el correo llegan en la URL: el broker de Laravel necesita los dos
 * para comprobar que el enlace es de esa persona.
 */
const RestablecerContrasenaScreen = () => {
  const [params] = useSearchParams();
  const navigate = useNavigate();

  const token = params.get('token') || '';
  const email = params.get('email') || '';

  const [password, setPassword] = useState('');
  const [confirmacion, setConfirmacion] = useState('');
  const [verClave, setVerClave] = useState(false);
  const [enviando, setEnviando] = useState(false);
  const [error, setError] = useState('');
  const [listo, setListo] = useState(false);

  const enviar = async (e) => {
    e.preventDefault();
    setError('');

    if (password.length < MINIMO) {
      setError(`La contraseña debe tener al menos ${MINIMO} caracteres.`);
      return;
    }

    if (password !== confirmacion) {
      setError('Las dos contraseñas no coinciden.');
      return;
    }

    setEnviando(true);

    try {
      await apiClient.post('/password/restablecer', {
        token,
        email,
        password,
        password_confirmation: confirmacion,
      });

      setListo(true);
      showSuccessToast('Contraseña cambiada. Ya puedes iniciar sesión.');
      setTimeout(() => navigate('/admin/login'), 2500);
    } catch (err) {
      setError(
        err instanceof ApiError
          ? (Object.values(err.data?.errors || {}).flat().join(' ') || err.data?.message || 'No se pudo cambiar la contraseña.')
          : 'Error al conectar con el servidor. Verifica que el backend este encendido.'
      );
    } finally {
      setEnviando(false);
    }
  };

  // Sin token o sin correo el enlace no sirve: lo decimos antes de que escriba
  // una contrasena para nada.
  const enlaceIncompleto = !token || !email;

  return (
    <div className="flex min-h-screen items-center justify-center bg-slate-950 p-4">
      <div className="w-full max-w-md rounded-3xl border border-slate-800 bg-slate-900 p-8 shadow-2xl">
        <h1 className="text-2xl font-bold text-white">Elegir una contraseña nueva</h1>

        {enlaceIncompleto ? (
          <p className="mt-4 rounded-xl border-l-4 border-red-500 bg-red-500/10 p-3 text-sm font-semibold text-red-300">
            Este enlace está incompleto. Vuelve a pedirlo desde &laquo;¿Olvidaste tu contraseña?&raquo;.
          </p>
        ) : listo ? (
          <p className="mt-4 flex items-start rounded-xl bg-green-500/10 p-4 text-sm text-green-300">
            <CheckCircle2 className="mr-2 mt-0.5 h-4 w-4 shrink-0" />
            Tu contraseña se cambió correctamente. Te llevamos al inicio de sesión…
          </p>
        ) : (
          <>
            <p className="mt-2 text-sm text-slate-400">
              Para la cuenta <span className="font-semibold text-slate-200">{email}</span>
            </p>

            {error && (
              <p className="mt-4 rounded-xl border-l-4 border-red-500 bg-red-500/10 p-3 text-sm font-semibold text-red-300">
                {error}
              </p>
            )}

            <form onSubmit={enviar} className="mt-6 space-y-4">
              <label className="block text-sm font-semibold text-slate-200">
                Contraseña nueva
                <div className="relative mt-1">
                  <Lock className="absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-500" />
                  <input
                    type={verClave ? 'text' : 'password'}
                    autoFocus
                    value={password}
                    onChange={(e) => setPassword(limitText(e.target.value, 100))}
                    className="w-full rounded-xl border border-slate-700 bg-slate-800 py-3 pl-10 pr-11 font-normal text-slate-100 outline-none focus:ring-2 focus:ring-yellow-400"
                  />
                  <button
                    type="button"
                    onClick={() => setVerClave((v) => !v)}
                    aria-label={verClave ? 'Ocultar contraseña' : 'Mostrar contraseña'}
                    className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-500 hover:text-slate-300"
                  >
                    {verClave ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                  </button>
                </div>
              </label>

              <label className="block text-sm font-semibold text-slate-200">
                Repite la contraseña
                <div className="relative mt-1">
                  <Lock className="absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-500" />
                  <input
                    type={verClave ? 'text' : 'password'}
                    value={confirmacion}
                    onChange={(e) => setConfirmacion(limitText(e.target.value, 100))}
                    className="w-full rounded-xl border border-slate-700 bg-slate-800 py-3 pl-10 pr-4 font-normal text-slate-100 outline-none focus:ring-2 focus:ring-yellow-400"
                  />
                </div>
              </label>

              <p className="text-xs text-slate-500">
                Mínimo {MINIMO} caracteres. Al cambiarla se cerrarán todas las sesiones abiertas de
                esta cuenta.
              </p>

              <button
                type="submit"
                disabled={enviando}
                className="flex w-full items-center justify-center rounded-xl bg-yellow-400 px-4 py-3 font-bold text-slate-900 hover:bg-yellow-300 disabled:opacity-60"
              >
                {enviando ? <Loader2 className="mr-2 h-5 w-5 animate-spin" /> : <Save className="mr-2 h-5 w-5" />}
                Guardar contraseña
              </button>
            </form>
          </>
        )}

        <Link
          to="/admin/login"
          className="mt-6 flex items-center justify-center text-sm font-semibold text-slate-400 hover:text-yellow-400"
        >
          <ArrowLeft className="mr-1.5 h-4 w-4" />
          Volver al inicio de sesión
        </Link>
      </div>
    </div>
  );
};

export default RestablecerContrasenaScreen;
