"use client";

import { useState } from "react";
import { Check, Copy } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

export function CopyInviteLink({ inviteCode }: { inviteCode: string }) {
  const [copied, setCopied] = useState(false);
  const [url, setUrl] = useState(`/join/${inviteCode}`);

  const resolveUrl = () => `${window.location.origin}/join/${inviteCode}`;

  const copy = async () => {
    const full = resolveUrl();
    try {
      await navigator.clipboard.writeText(full);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      setUrl(full);
    }
  };

  return (
    <div className="flex gap-2">
      <Input
        readOnly
        value={resolveUrl()}
        onFocus={(e) => {
          setUrl(resolveUrl());
          e.currentTarget.select();
        }}
        aria-label="Enlace de invitación"
      />
      <Button type="button" variant="outline" onClick={copy}>
        {copied ? <Check className="size-4" /> : <Copy className="size-4" />}
        {copied ? "Copiado" : "Copiar"}
      </Button>
    </div>
  );
}
