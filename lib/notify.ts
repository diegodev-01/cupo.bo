"use client";

import { useEffect } from "react";
import toast from "react-hot-toast";
import type { ActionState } from "@/lib/groups";
import {
  FALLBACK_ERROR_MESSAGE,
  SUCCESS_MESSAGES,
  type ToastKey,
} from "@/lib/toast-messages";

/**
 * Shows the result of a server action. The toast id is the action key, so repeated results of
 * the same action replace each other instead of stacking (and an error replaces a success).
 */
export function notifyResult(result: ActionState, key: ToastKey): void {
  if (result?.ok) {
    toast.success(SUCCESS_MESSAGES[key], { id: key });
  } else if (result?.error !== undefined) {
    toast.error(result.error || FALLBACK_ERROR_MESSAGE, { id: key });
  }
}

/** Toasts every new `useActionState` result. */
export function useActionToast(state: ActionState, key: ToastKey): void {
  useEffect(() => {
    notifyResult(state, key);
  }, [state, key]);
}
