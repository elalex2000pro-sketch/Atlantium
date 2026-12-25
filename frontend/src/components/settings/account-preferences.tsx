"use client";

import { useEffect, useState, type FormEvent } from "react";
import { KeyRound, UserRound } from "lucide-react";

import { useAuth } from "@/components/auth-provider";
import { api, tokenStore } from "@/lib/api";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { SettingsCard } from "./settings-ui";

export function AccountPreferences() {
  const { user, refreshUser } = useAuth();
  const [name, setName] = useState(user?.full_name ?? "");
  const [zone, setZone] = useState(user?.timezone ?? "UTC");
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [busy, setBusy] = useState<"profile" | "password" | null>(null);
  const [profileNotice, setProfileNotice] = useState("");
  const [passwordNotice, setPasswordNotice] = useState("");

  useEffect(() => {
    if (user?.full_name !== undefined) setName(user.full_name ?? "");
  }, [user?.full_name]);

  useEffect(() => {
    if (user?.timezone) setZone(user.timezone);
  }, [user?.timezone]);

  async function saveProfile(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy("profile");
    setProfileNotice("");
    try {
      const profile = await api.updateAccount({ full_name: name.trim(), timezone: zone.trim() });
      setName(profile.full_name ?? "");
      setZone(profile.timezone);
      await refreshUser();
      setProfileNotice("Perfil guardado.");
    } catch (cause) {
      setProfileNotice(cause instanceof Error ? cause.message : "No se pudo guardar el perfil.");
    } finally {
      setBusy(null);
    }
  }

  async function changePassword(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy("password");
    setPasswordNotice("");
    try {
      const session = await api.changeAccountPassword({ current_password: currentPassword, new_password: newPassword });
      tokenStore.set(session.access_token);
      setCurrentPassword("");
      setNewPassword("");
      // Reconnect authenticated transports with the newly issued token.
      window.location.reload();
    } catch (cause) {
      setPasswordNotice(cause instanceof Error ? cause.message : "No se pudo cambiar la contraseña.");
      setBusy(null);
    }
  }

  return (
    <>
      <SettingsCard icon={UserRound} title="Editar perfil" id="setting-edit-profile" collapsible nested>
        <form onSubmit={saveProfile} className="space-y-3">
          <Label htmlFor="settings-account-name">Nombre visible</Label>
          <Input id="settings-account-name" value={name} maxLength={200} autoComplete="name"
            onChange={(event) => setName(event.target.value)} />
          <Label htmlFor="settings-account-zone">Zona horaria</Label>
          <Input id="settings-account-zone" value={zone} maxLength={64} required placeholder="Europe/Madrid"
            onChange={(event) => setZone(event.target.value)} />
          {profileNotice && <p role="status">{profileNotice}</p>}
          <Button type="submit" disabled={busy !== null}>Guardar perfil</Button>
        </form>
      </SettingsCard>
      <SettingsCard icon={KeyRound} title="Cambiar contraseña" id="setting-change-password" collapsible nested>
        <form onSubmit={changePassword} className="space-y-3">
          <p className="text-sm text-muted-foreground">Las sesiones anteriores deberán volver a iniciar sesión.</p>
          <Label htmlFor="settings-current-password">Contraseña actual</Label>
          <Input id="settings-current-password" type="password" required maxLength={128} autoComplete="current-password"
            value={currentPassword} onChange={(event) => setCurrentPassword(event.target.value)} />
          <Label htmlFor="settings-new-password">Contraseña nueva</Label>
          <Input id="settings-new-password" type="password" required minLength={8} maxLength={72} autoComplete="new-password"
            value={newPassword} onChange={(event) => setNewPassword(event.target.value)} />
          {passwordNotice && <p role="alert">{passwordNotice}</p>}
          <Button type="submit" disabled={busy !== null}>Guardar contraseña</Button>
        </form>
      </SettingsCard>
    </>
  );
}
