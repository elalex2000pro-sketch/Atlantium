"use client";

import { useEffect, useState, type FormEvent } from "react";
import { KeyRound } from "lucide-react";

import { api, type GeminiCredentialsResponse } from "@/lib/api";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { SettingsCard } from "./settings-ui";

type Credential = GeminiCredentialsResponse["credentials"][number];

function CredentialManager({ onChange }: { onChange: () => void }) {
  const [data, setData] = useState<GeminiCredentialsResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [editId, setEditId] = useState<string | null>(null);
  const [label, setLabel] = useState("");
  const [key, setKey] = useState("");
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

  function clearForm() {
    setEditId(null);
    setLabel("");
    setKey("");
  }

  async function mutate(change: () => Promise<GeminiCredentialsResponse>) {
    setBusy(true);
    setError("");
    try {
      setData(await change());
      clearForm();
      onChange();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "No se pudo guardar el cambio.");
    } finally {
      setBusy(false);
    }
  }

  function edit(credential: Credential) {
    setEditId(credential.id);
    setLabel(credential.label);
    setKey("");
    setError("");
    document.getElementById("gemini-credential-label")?.focus();
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const payload = { label: label.trim(), ...(key.trim() ? { api_key: key.trim() } : {}) };
    if (!payload.label || (!editId && !payload.api_key)) return;
    void mutate(() => editId ? api.editGeminiCredential(editId, payload) : api.createGeminiCredential(payload));
  }

  if (loading) return <p role="status">Cargando credenciales…</p>;
  if (!data) return <p role="alert">{error}</p>;

  return (
    <div className="space-y-4">
      <p className="text-sm text-muted-foreground">
        Gemini usa la credencial seleccionada. Puedes cambiarla sin modificar el proveedor ni el modelo.
      </p>
      {(data.primary_present || data.credentials.length > 0) ? (
        <ul className="divide-y divide-border">
          {data.primary_present && (
            <li className="flex flex-wrap items-center justify-between gap-2 py-2">
              <span className="text-sm">Clave principal {data.primary_active && <strong>· Activa</strong>}</span>
              {!data.primary_active && <Button type="button" variant="outline" size="sm" disabled={busy}
                onClick={() => void mutate(() => api.selectGeminiCredential(null))}>Usar clave principal</Button>}
            </li>
          )}
          {data.credentials.map((credential) => (
            <li key={credential.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
              <span className="min-w-0 break-all text-sm">{credential.label} {credential.active && <strong>· Activa</strong>}</span>
              <div className="flex flex-wrap gap-1">
                {!credential.active && <Button type="button" variant="outline" size="sm" disabled={busy}
                  aria-label={`Usar ${credential.label}`}
                  onClick={() => void mutate(() => api.selectGeminiCredential(credential.id))}>Usar</Button>}
                <Button type="button" variant="ghost" size="sm" disabled={busy}
                  aria-label={`Editar ${credential.label}`} onClick={() => edit(credential)}>Editar</Button>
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
      <form className="space-y-3" onSubmit={submit}>
        <div className="grid gap-3 sm:grid-cols-2">
          <div className="space-y-1">
            <Label htmlFor="gemini-credential-label">Nombre de la credencial</Label>
            <Input id="gemini-credential-label" maxLength={80} required value={label}
              onChange={(event) => setLabel(event.target.value)} />
          </div>
          <div className="space-y-1">
            <Label htmlFor="gemini-credential-secret">{editId ? "Nueva clave (opcional)" : "Clave Gemini"}</Label>
            <Input id="gemini-credential-secret" type="password" autoComplete="off" maxLength={500}
              required={!editId} value={key} onChange={(event) => setKey(event.target.value)} />
          </div>
        </div>
        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
        <div className="flex flex-wrap gap-2">
          <Button type="submit" size="sm" disabled={busy}>{editId ? "Guardar cambios" : "Añadir credencial"}</Button>
          {editId && <Button type="button" variant="outline" size="sm" onClick={clearForm}>Cancelar</Button>}
        </div>
      </form>
    </div>
  );
}

export function GeminiCredentials({ onChange }: { onChange: () => void }) {
  const [open, setOpen] = useState(false);

  return (
    <SettingsCard icon={KeyRound} title="Claves Gemini" id="setting-gemini-keys"
      description="Añade credenciales y elige cuál usará Gemini." collapsible onToggle={setOpen}>
      {open && <CredentialManager onChange={onChange} />}
    </SettingsCard>
  );
}
