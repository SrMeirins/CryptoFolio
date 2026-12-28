import { api } from './client'

// Copias de seguridad (#453): exportar, revisar, restaurar y volver atrás.

export type BackupTable =
  | 'networks' | 'network_assets' | 'wallets' | 'wallet_addresses' | 'csv_imports' | 'transactions'
  | 'raw_transactions' | 'asset_metadata' | 'app_config' | 'cobertura_revisiones' | 'fiscal_declaraciones' | 'irpf_escalas'
  | 'entidades_custodia' | 'wallet_entidades'

export type BackupCounts = Partial<Record<BackupTable, number>>

export interface BackupPreview {
  schema: number
  exported_at: string
  encrypted: boolean
  counts: BackupCounts
  current: BackupCounts
}

/** Qué generó la copia previa; null en las guardadas antes de saberlo (#864). */
export type OrigenCopiaPrevia = 'restauracion' | 'zona-horaria' | 'borrado'

export interface BackupSnapshot {
  id: string
  created_at: string
  schema: number
  counts: BackupCounts
  origen?: OrigenCopiaPrevia | null
}

/** Copias automáticas (#454): por qué no están disponibles, si no lo están. */
export type AutoBackupUnavailable = 'sin-carpeta' | 'sin-clave'

export interface AutoBackupFile { name: string; size: number; created_at: string }

export interface AutoBackupStatus {
  available: boolean
  reason: AutoBackupUnavailable | null
  settings: { enabled: boolean; frequencyHours: number; keep: number }
  files: AutoBackupFile[]
  lastFailure: { at: string; message: string } | null
}

export const backupApi = {
  /** Con contraseña, la copia sale cifrada; va en el cuerpo, nunca en la URL. */
  export: (password?: string) => api.post<Record<string, unknown>>('/settings/backup', password ? { password } : {}),
  preview: (backup: unknown, password?: string) => api.post<BackupPreview>('/settings/backup/preview', { backup, password }),
  restore: (backup: unknown, password?: string) =>
    api.post<{ restored: BackupCounts; snapshotId: string }>('/settings/backup/restore', { backup, password, confirm: true }),
  snapshots: () => api.get<BackupSnapshot[]>('/settings/backup/snapshots'),
  auto: () => api.get<AutoBackupStatus>('/settings/backup/auto'),
  autoRun: () => api.post<{ name: string; rotated: number }>('/settings/backup/auto/run', { confirm: true }),
  /** La copia automática se descarga recifrada con la contraseña: así sirve en otro equipo. */
  autoDownload: (name: string, password: string) =>
    api.post<Record<string, unknown>>(`/settings/backup/auto/${encodeURIComponent(name)}/download`, { password }),
  autoRestore: (name: string) =>
    api.post<{ restored: BackupCounts; snapshotId: string }>(`/settings/backup/auto/${encodeURIComponent(name)}/restore`, { confirm: true }),
  /** Elimina una copia previa de la base de datos (#864). No toca los datos actuales. */
  deleteSnapshot: (id: string) => api.delete<{ deleted: true }>(`/settings/backup/snapshots/${encodeURIComponent(id)}`, { confirm: true }),
  deleteAllSnapshots: () => api.delete<{ deleted: number }>('/settings/backup/snapshots', { confirm: true }),
  revert: (id: string) => api.post<{ reverted: boolean }>(`/settings/backup/snapshots/${encodeURIComponent(id)}/revert`, { confirm: true }),
}
