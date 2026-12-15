import { useState } from "react";
import { ArrowRight, Eye, EyeOff, KeyRound, Loader2 } from "lucide-react";

import { useAuth } from "@/components/auth-provider";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { saveRecoveryHint } from "@/lib/recovery-hint";
import styles from "./login.module.css";

export type AccessMode = "login" | "register";

interface AccessProps {
  mode: AccessMode;
  email: string;
  setEmail: (value: string) => void;
  busy: boolean;
  setBusy: (value: boolean) => void;
  onRecover: () => void;
}

export function AccessForm({ mode, email, setEmail, busy, setBusy, onRecover }: AccessProps) {
  const { login, register } = useAuth();
  const creating = mode === "register";
  const [visible, setVisible] = useState(false);
  const [error, setError] = useState<{ message: string; field?: string } | null>(null);

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;

    const form = event.currentTarget;
    const values = new FormData(form);
    const read = (key: string) => String(values.get(key) ?? "");
    const address = read("email").trim();
    const password = read("password");
    const question = read("recovery-question").trim();
    const answer = read("recovery-answer").trim();
    function invalid(field: string, message: string) {
      setError({ field, message });
      form.querySelector<HTMLInputElement>(`#${field}`)?.focus();
    }
    if (!address || !form.querySelector<HTMLInputElement>("#email")?.validity.valid ||
        !address.split("@")[1]?.includes(".")) {
      return invalid("email", "Escribe un correo válido, por ejemplo, nombre@centro.es.");
    }
    if (password.length < 8) {
      return invalid("password", "La contraseña debe tener al menos 8 caracteres.");
    }
    if (creating && question.length < 4) {
      return invalid("recoveryQuestion", "Escribe una pregunta de al menos 4 caracteres.");
    }
    if (creating && answer.length < 2) {
      return invalid("recoveryAnswer", "Escribe una respuesta de al menos 2 caracteres.");
    }

    setError(null);
    setBusy(true);
    try {
      if (creating) {
        await register(address, password, read("name").trim() || undefined, { question, answer });
        saveRecoveryHint(address, question);
      } else {
        await login(address, password);
      }
    } catch (cause) {
      setError({ message: cause instanceof Error ? cause.message : "No se pudo acceder. Inténtalo de nuevo." });
    } finally {
      setBusy(false);
    }
  }

  function field(id: string) {
    return {
      id,
      required: true,
      disabled: busy,
      "aria-invalid": error?.field === id,
      "aria-describedby": error?.field === id ? "access-error" : undefined,
    };
  }

  return (
    <>
      <h1 className={styles.title}>{creating ? "Crea tu cuenta" : "Bienvenido de nuevo"}</h1>
      <p className={styles.subtitle}>
        {creating ? "Empieza con tu correo y elige una contraseña." : "Entra para ver tu plan de hoy."}
      </p>
      <form className={styles.form} noValidate onSubmit={submit}
        onInput={() => { if (error) setError(null); }}>
        {creating && (
          <div className="space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <Label htmlFor="fullName">Nombre</Label>
              <span className={styles.hint}>Opcional</span>
            </div>
            <Input id="fullName" name="name" disabled={busy} placeholder="Tu nombre" maxLength={200} autoComplete="name" />
          </div>
        )}
        <div className="space-y-1.5">
          <Label htmlFor="email">Email</Label>
          <Input {...field("email")} name="email" type="email" value={email}
            onChange={(event) => setEmail(event.target.value)} placeholder="nombre@centro.es"
            autoComplete="username" inputMode="email" autoCapitalize="none" autoCorrect="off" spellCheck={false} />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="password">Contraseña</Label>
          <div className="relative">
            <Input {...field("password")} name="password" type={visible ? "text" : "password"}
              placeholder={creating ? "Mínimo 8 caracteres" : "Tu contraseña"}
              minLength={8} maxLength={creating ? 128 : undefined} className="pr-12"
              autoComplete={creating ? "new-password" : "current-password"} spellCheck={false} autoCapitalize="none" />
            <button type="button" className={styles.reveal} disabled={busy}
              aria-label={visible ? "Ocultar contraseña" : "Mostrar contraseña"}
              onClick={() => setVisible(value => !value)}>
              {visible ? <EyeOff aria-hidden="true" size={18} /> : <Eye aria-hidden="true" size={18} />}
            </button>
          </div>
        </div>
        {creating ? (
          <fieldset className={styles.recovery}>
            <legend><KeyRound aria-hidden="true" size={15} /> Recuperación de la cuenta</legend>
            <p className={styles.hint}>
              Si olvidas tu contraseña, necesitarás esta respuesta. Tu pregunta será visible al introducir tu correo.
            </p>
            <div className="space-y-1.5">
              <Label htmlFor="recoveryQuestion">Pregunta</Label>
              <Input {...field("recoveryQuestion")} name="recovery-question" autoComplete="off"
                placeholder="¿Qué palabra inventé?" minLength={4} maxLength={200} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="recoveryAnswer">Respuesta</Label>
              <Input {...field("recoveryAnswer")} type="password" name="recovery-answer"
                placeholder="Una respuesta que solo tú sepas" minLength={2} maxLength={72} autoComplete="off" />
            </div>
          </fieldset>
        ) : (
          <button type="button" disabled={busy} className={styles.forgot} onClick={onRecover}>
            ¿Has olvidado tu contraseña?
          </button>
        )}
        {error && <p className={styles.error} role="alert" id="access-error">{error.message}</p>}
        <Button type="submit" className="w-full" size="lg" disabled={busy}>
          {busy ? "Procesando…" : creating ? "Crear cuenta" : "Entrar"}
          {busy ? <Loader2 className="animate-spin" aria-hidden="true" /> : <ArrowRight aria-hidden="true" />}
        </Button>
      </form>
      <p className={styles.foot}>
        {creating
          ? "El correo y la pregunta se guardan también en este dispositivo como pista de recuperación."
          : "Si compartes el dispositivo, cierra la sesión al terminar."}
      </p>
    </>
  );
}
