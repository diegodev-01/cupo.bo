type DbError = { code?: string; message?: string } | null | undefined;

/**
 * Spanish message for the database exceptions of the group lifecycle that the user can act on
 * (archived group, missing leader rights). Everything else gets `fallback`.
 */
export function friendlyGroupError(error: DbError, fallback: string): string {
  if (error?.message === "GROUP_ARCHIVED") {
    return "Este grupo está archivado. Restáuralo para volver a usarlo.";
  }
  if (error?.message === "NOT_GROUP_LEADER") {
    return "Solo el líder del grupo puede realizar esta acción.";
  }
  if (error?.code === "42501") {
    return "No tienes permiso para realizar esta acción.";
  }
  return fallback;
}
