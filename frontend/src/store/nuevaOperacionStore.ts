import { create } from 'zustand'

// Diálogo «Nueva operación» (#551): lo abren el botón de la barra superior y de
// Historial, la tecla «N» en cualquier pantalla y los vacíos de primer uso.
interface NuevaOperacionState {
  open: boolean
  setOpen: (open: boolean) => void
}

export const useNuevaOperacionStore = create<NuevaOperacionState>(set => ({
  open: false,
  setOpen: open => set({ open }),
}))
