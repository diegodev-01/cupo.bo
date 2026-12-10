/** Shape of the errors that the auth client returns (`{ error }`); it never throws. */
type AuthFailure = {
  code?: string;
  status?: number;
  retryAfter?: number;
} | null;

/**
 * Spanish message for a failed auth call. The backend's own messages are not shown: some of
 * them reveal which addresses have an account.
 */
export function authErrorMessage(error: AuthFailure): string {
  if (!error) return "Ocurrió un error. Inténtalo de nuevo.";
  switch (error.code) {
    case "INVALID_EMAIL_OR_PASSWORD":
      return "Correo o contraseña incorrectos.";
    case "EMAIL_NOT_VERIFIED":
      return "Debes verificar tu correo. Te enviamos un nuevo enlace de verificación.";
    case "PASSWORD_TOO_SHORT":
      return "La contraseña es demasiado corta.";
    case "PASSWORD_TOO_LONG":
      return "La contraseña es demasiado larga.";
    case "USER_ALREADY_EXISTS":
    case "USER_ALREADY_EXISTS_USE_ANOTHER_EMAIL":
      return "Ya existe una cuenta con este correo. Inicia sesión o restablece tu contraseña.";
    case "INVALID_TOKEN":
      return "El enlace no es válido o ya venció. Solicita uno nuevo.";
    case "BANNED_USER":
      return "Esta cuenta está suspendida.";
    case "over_request_rate_limit":
      return error.retryAfter
        ? `Demasiados intentos. Inténtalo de nuevo en ${error.retryAfter} segundos.`
        : "Demasiados intentos. Inténtalo de nuevo en un minuto.";
    default:
      break;
  }
  if (error.status === 0) {
    return "No se pudo conectar con el servidor. Revisa tu conexión.";
  }
  return "Ocurrió un error. Inténtalo de nuevo.";
}
