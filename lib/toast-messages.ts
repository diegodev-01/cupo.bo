// Fixed keys for the success toasts. Server actions that redirect pass only a key through the
// flash cookie, so the cookie never carries user input or database error text.
export const SUCCESS_MESSAGES = {
  "group.created": "Grupo creado.",
  "group.joined": "Te uniste al grupo.",
  "group.archived": "Grupo archivado.",
  "group.restored": "Grupo restaurado.",
  "group.deleted": "Grupo eliminado.",
  "group.left": "Saliste del grupo.",
  "service.created": "Servicio creado.",
  "service.deleted": "Servicio eliminado.",
  "service.updated": "Servicio actualizado.",
  "credentials.saved": "Credenciales guardadas.",
  "subscription.created": "Te suscribiste al servicio.",
  "subscription.cancelled": "Suscripción cancelada.",
  "receipt.submitted": "Comprobante enviado.",
  "payment.approved": "Pago aprobado.",
  "payment.cash_paid": "Pago marcado como pagado.",
  "payment.rejected": "Pago rechazado.",
  "reminder.marked": "Recordatorio registrado.",
  "profile.updated": "Perfil actualizado.",
  "member.phone_updated": "Teléfono del miembro actualizado.",
  "push.enabled": "Notificaciones activadas.",
  "push.disabled": "Notificaciones desactivadas.",
} as const;

export type ToastKey = keyof typeof SUCCESS_MESSAGES;

export const FALLBACK_ERROR_MESSAGE = "Ocurrió un error. Inténtalo de nuevo.";

export function isToastKey(value: unknown): value is ToastKey {
  return (
    typeof value === "string" &&
    Object.prototype.hasOwnProperty.call(SUCCESS_MESSAGES, value)
  );
}

export const FLASH_COOKIE = "flash";
