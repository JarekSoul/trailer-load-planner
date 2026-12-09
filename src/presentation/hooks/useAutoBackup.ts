import { useCallback, useEffect, useState } from 'react';
import {
  chooseBackupFolder,
  isAutoBackupSupported,
  loadAutoBackupMeta,
  runMonthlyBackup,
  type AutoBackupMeta,
  type AutoBackupResult,
  type AutoBackupStatus,
} from '@infrastructure/index';

const EVENT = 'tlp-autobackup';

export interface AutoBackupState {
  supported: boolean;
  /** Estado del último intento (al abrir la app o con un botón). */
  status: AutoBackupStatus | 'checking';
  meta: AutoBackupMeta | null;
  message?: string;
  /** Elegir (o cambiar) la carpeta y hacer el respaldo del mes si falta. */
  chooseFolder: () => Promise<AutoBackupResult | null>;
  /** Dar el permiso que el navegador pide tras reabrirse, y respaldar si falta el del mes. */
  grantPermission: () => Promise<AutoBackupResult>;
  /** Forzar el respaldo ya (sobrescribe el archivo del mes). */
  backupNow: () => Promise<AutoBackupResult>;
}

/** Al abrir la app hace solo el respaldo mensual si ya hay carpeta y permiso. */
export function useAutoBackup(): AutoBackupState {
  const supported = isAutoBackupSupported();
  const [status, setStatus] = useState<AutoBackupState['status']>(supported ? 'checking' : 'unsupported');
  const [meta, setMeta] = useState<AutoBackupMeta | null>(() => loadAutoBackupMeta());
  const [message, setMessage] = useState<string | undefined>();

  const show = useCallback((r: AutoBackupResult) => {
    setStatus(r.status);
    setMessage(r.message);
    setMeta(loadAutoBackupMeta());
  }, []);
  // Quien cambia algo avisa a los demás (el aviso de la app y el panel de Historial se mantienen al día).
  const apply = useCallback(
    (r: AutoBackupResult) => {
      show(r);
      window.dispatchEvent(new CustomEvent<AutoBackupResult>(EVENT, { detail: r }));
    },
    [show],
  );
  useEffect(() => {
    const on = (e: Event) => show((e as CustomEvent<AutoBackupResult>).detail);
    window.addEventListener(EVENT, on);
    return () => window.removeEventListener(EVENT, on);
  }, [show]);

  useEffect(() => {
    if (!supported) return;
    let alive = true;
    void runMonthlyBackup().then((r) => alive && apply(r));
    return () => {
      alive = false;
    };
  }, [supported, apply]);

  const chooseFolder = useCallback(async () => {
    const name = await chooseBackupFolder();
    if (!name) return null;
    const r = await runMonthlyBackup({ force: true, askPermission: true });
    apply(r);
    return r;
  }, [apply]);

  const grantPermission = useCallback(async () => {
    const r = await runMonthlyBackup({ askPermission: true });
    apply(r);
    return r;
  }, [apply]);

  const backupNow = useCallback(async () => {
    const r = await runMonthlyBackup({ force: true, askPermission: true });
    apply(r);
    return r;
  }, [apply]);

  return { supported, status, meta, message, chooseFolder, grantPermission, backupNow };
}
