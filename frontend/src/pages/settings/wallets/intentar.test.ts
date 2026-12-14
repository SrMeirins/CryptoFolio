import { describe, expect, it, vi } from 'vitest'
import { ApiError } from '../../../api/client'
import { intentar } from './intentar'

describe('intentar (#711)', () => {
  it('si la acción va bien no avisa', async () => {
    const fail = vi.fn()
    expect(await intentar(fail, 'No se pudo', async () => 1)).toBe(true)
    expect(fail).not.toHaveBeenCalled()
  })

  it('si falla avisa con el título y el error, sin propagarlo', async () => {
    const fail = vi.fn()
    const error = new ApiError(409, 'Tiene 1 operación: reasígnala o bórrala antes', {})
    expect(await intentar(fail, 'No se pudo borrar la wallet', () => Promise.reject(error))).toBe(false)
    expect(fail).toHaveBeenCalledWith('No se pudo borrar la wallet', error)
  })
})
