import { useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowLeft, Loader2, Mail, Send } from 'lucide-react';
import { apiClient, ApiError } from '../../lib/apiClient';
import { isValidEmail } from '../../utils/validators';
import { limitText } from '../../utils/inputFormatters';

/**
 * Pedir el enlace para elegir una contrasena nueva.
 *
 * El servidor responde siempre lo mismo, exista o no la cuenta, para que nadie
 * pueda averiguar quien tiene acceso al sistema probando correos. Esta pantalla
 * respeta esa decision: muestra el mismo mensaje en todos los casos.
 */
const OlvideContrasenaScreen = () => {
  const [email, setEmail] = useState('');
  const [enviando, setEnviando] = useState(false);
  const [enviado, setEnviado] = useState(false);
  const [error, setError] = useState('');

  const enviar = async (e) => {
    e.preventDefault();
    setError('');

    if (!isValidEmail(email.trim())) {
      setError('Escribe un correo con formato válido.');
      return;
    }

    setEnviando(true);

    try {
      await apiClient.post('/password/olvide', { email: email.trim() });
      setEnviado(true);
    } catch (err) {
      setError(
        err instanceof ApiError
          ? (err.status >= 500 ? 'No pudimos enviar el enlace en este momento. Inténtalo de nuevo más tarde.' : (err.data?.message || 'No se pudo enviar el enlace.'))
          : 'Error al conectar con el servidor. Verifica que el backend este encendido.'
      );
    } finally {
      setEnviando(false);
    }
  };

  return (
    <div className="flex min-h-screen items-center justify-center bg-slate-950 p-4">
      <div className="w-full max-w-md rounded-3xl border border-slate-800 bg-slate-900 p-8 shadow-2xl">
        <h1 className="text-2xl font-bold text-white">Recuperar contraseña</h1>

        {enviado ? (
          <>
            <p className="mt-3 rounded-xl bg-green-500/10 p-4 text-sm text-green-300">
              Si ese correo corresponde a una cuenta activa, te enviamos un enlace para elegir una
              contraseña nueva. <strong>Revisa también la carpeta de correo no deseado.</strong>
            </p>
            <p className="mt-3 text-xs text-slate-400">
              El enlace caduca en una hora y solo se puede usar una vez.
            </p>
          </>
        ) : (
          <>
            <p className="mt-2 text-sm text-slate-400">
              Escribe el correo de tu cuenta y te enviaremos un enlace para elegir una contraseña
              nueva.
            </p>

            {error && (
              <p className="mt-4 rounded-xl border-l-4 border-red-500 bg-red-500/10 p-3 text-sm font-semibold text-red-300">
                {error}
              </p>
            )}

            <form onSubmit={enviar} className="mt-6">
              <label className="block text-sm font-semibold text-slate-200">
                Correo electrónico
                <div className="relative mt-1">
                  <Mail className="absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-500" />
                  <input
                    type="email"
                    autoFocus
                    value={email}
                    onChange={(e) => setEmail(limitText(e.target.value, 100))}
                    placeholder="tucorreo@ejemplo.com"
                    className="w-full rounded-xl border border-slate-700 bg-slate-800 py-3 pl-10 pr-4 font-normal text-slate-100 outline-none focus:ring-2 focus:ring-yellow-400"
                  />
                </div>
              </label>

              <button
                type="submit"
                disabled={enviando}
                className="mt-5 flex w-full items-center justify-center rounded-xl bg-yellow-400 px-4 py-3 font-bold text-slate-900 hover:bg-yellow-300 disabled:opacity-60"
              >
                {enviando ? <Loader2 className="mr-2 h-5 w-5 animate-spin" /> : <Send className="mr-2 h-5 w-5" />}
                Enviarme el enlace
              </button>
            </form>
          </>
        )}

        <Link
          to="/login"
          className="mt-6 flex items-center justify-center text-sm font-semibold text-slate-400 hover:text-yellow-400"
        >
          <ArrowLeft className="mr-1.5 h-4 w-4" />
          Volver al inicio de sesión
        </Link>
      </div>
    </div>
  );
};

export default OlvideContrasenaScreen;
