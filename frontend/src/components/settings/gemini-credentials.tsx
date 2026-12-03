"use client";

import { useEffect, useState } from "react";
import { KeyRound } from "lucide-react";

import { api, type GeminiCredentialsResponse } from "@/lib/api";
import { Button } from "@/components/ui/button";
import { SettingsCard } from "./settings-ui";

function CredentialManager({ onChange }: { onChange: () => void }) {
  const [data, setData] = useState<GeminiCredentialsResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    let live = true;
    void api.getGeminiCredentials().then((value) => {
      if (live) setData(value);
    }).catch(() => {
      if (live) setError("No se pudieron cargar las credenciales Gemini.");
    }).finally(() => {
      if (live) setLoading(false);
    });
    return () => { live = false; };
  }, []);

  async function mutate(change: () => Promise<GeminiCredentialsResponse>) {
    setBusy(true);
    setError("");
    try {
      setData(await change());
      onChange();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "No se pudo eliminar la credencial.");
    } finally {
      setBusy(false);
    }
  }

  if (loading) return <p role="status">Cargando credenciales…</p>;
  if (!data) return <p role="alert">{error}</p>;

  return (
    <div className="space-y-4">
      <p className="text-sm text-muted-foreground">
        Las claves existentes se conservan cifradas. Puedes eliminarlas cuando quieras.
      </p>
      {(data.primary_present || data.credentials.length > 0) ? (
        <ul className="divide-y divide-border">
          {data.primary_present && (
            <li className="flex flex-wrap items-center justify-between gap-2 py-2">
              <span className="text-sm">Clave principal</span>
              <Button type="button" variant="ghost" size="sm" disabled={busy}
                onClick={() => {
                  if (window.confirm("¿Eliminar la clave principal de Gemini?")) {
                    void mutate(async () => {
                      await api.deleteAiKey("gemini", true);
                      return api.getGeminiCredentials();
                    });
                  }
                }}>Eliminar clave principal</Button>
            </li>
          )}
          {data.credentials.map((credential) => (
            <li key={credential.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
              <span className="min-w-0 break-all text-sm">{credential.label}</span>
              <div className="flex flex-wrap gap-1">
                <Button type="button" variant="ghost" size="sm" disabled={busy}
                  aria-label={`Eliminar ${credential.label}`} onClick={() => {
                    if (window.confirm(`¿Eliminar la credencial «${credential.label}»?`)) {
                      void mutate(() => api.removeGeminiCredential(credential.id));
                    }
                  }}>Eliminar</Button>
              </div>
            </li>
          ))}
        </ul>
      ) : <p className="text-sm text-muted-foreground">Todavía no hay claves Gemini guardadas.</p>}
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
    </div>
  );
}

export function GeminiCredentials({ onChange }: { onChange: () => void }) {
  const [open, setOpen] = useState(false);

  return (
    <SettingsCard icon={KeyRound} title="Claves Gemini" id="setting-gemini-keys"
      description="Consulta o elimina las claves Gemini guardadas." collapsible onToggle={setOpen}>
      {open && <CredentialManager onChange={onChange} />}
    </SettingsCard>
  );
}
