"use client";

import {
  startTransition,
  useActionState,
  useEffect,
  useState,
} from "react";
import { submitPaymentReceiptAction } from "@/app/actions/payments";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import type { ActionState } from "@/lib/groups";
import { notifyResult } from "@/lib/notify";
import { IMAGE_ACCEPT, checkImageFile } from "@/lib/validation";

/** Receipt upload for a PENDING or REJECTED payment. Validates the image before sending. */
export function ReceiptUploadForm({
  paymentRecordId,
  onSuccess,
}: {
  paymentRecordId: string;
  /** Called once the receipt was saved, after the toast. */
  onSuccess?: () => void;
}) {
  // The toast is shown from the action itself, not from an effect: once the receipt is saved
  // the refreshed page replaces this form with the "under review" block, so an effect on
  // `state` could be skipped by the unmount.
  const [state, action, pending] = useActionState<ActionState, FormData>(
    async (prev, formData) => {
      const result = await submitPaymentReceiptAction(paymentRecordId, prev, formData);
      notifyResult(result, "receipt.submitted");
      if (result?.ok) onSuccess?.();
      return result;
    },
    undefined,
  );
  const [preview, setPreview] = useState<string | null>(null);
  const [fileError, setFileError] = useState<string | null>(null);
  const [hasFile, setHasFile] = useState(false);

  useEffect(() => {
    return () => {
      if (preview) URL.revokeObjectURL(preview);
    };
  }, [preview]);

  const onFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const input = e.currentTarget;
    const file = input.files?.[0];
    setFileError(null);
    setPreview(null);
    setHasFile(false);
    if (!file) return;

    const checked = await checkImageFile(file, "El comprobante");
    if (input.files?.[0] !== file) return;
    if ("error" in checked) {
      setFileError(checked.error);
      input.value = "";
      return;
    }
    setHasFile(true);
    setPreview(URL.createObjectURL(file));
  };

  const onSubmit = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (pending || fileError || !hasFile) return;
    const data = new FormData(e.currentTarget);
    startTransition(() => action(data));
  };

  const id = `receipt-${paymentRecordId}`;

  return (
    <form onSubmit={onSubmit} className="grid gap-3" aria-busy={pending}>
      <div className="grid gap-2">
        <Label htmlFor={id}>Comprobante de pago</Label>
        <Input
          id={id}
          name="receipt_file"
          type="file"
          accept={IMAGE_ACCEPT}
          required
          onChange={onFile}
          aria-invalid={fileError ? true : undefined}
          aria-describedby={`${id}-hint`}
        />
        <p id={`${id}-hint`} className="text-xs text-muted-foreground">
          Captura o foto en PNG, JPG o WebP, hasta 5 MB.
        </p>
      </div>
      {preview && (
        <div className="flex size-32 items-center justify-center overflow-hidden rounded-md border">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={preview}
            alt="Vista previa del comprobante seleccionado"
            width={128}
            height={128}
            className="size-full object-contain"
          />
        </div>
      )}
      <p role="alert" aria-live="assertive" className="text-sm text-red-600 dark:text-red-400">
        {fileError ?? state?.error}
      </p>
      <Button type="submit" disabled={pending || !hasFile} className="w-fit">
        {pending ? "Enviando..." : "Enviar comprobante"}
      </Button>
    </form>
  );
}
