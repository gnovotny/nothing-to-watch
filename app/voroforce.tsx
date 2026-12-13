import { useEffect, useState } from 'react'
import { store } from './store'
import { initVoroforce } from './vf'

export function Voroforce() {
  const [error, setError] = useState<Error | null>(null)

  useEffect(() => {
    const tryInit = async () => {
      try {
        await initVoroforce()
      } catch (e) {
        setError(e as Error)
      }
    }

    // attempt initial
    void tryInit()
    const unsub = store.subscribe(
      (s) => s.preset,
      () => {
        // Continue writes the cell count after the preset in the same click.
        // Start loading as soon as both settings are available.
        queueMicrotask(tryInit)
      },
    )
    return () => {
      unsub()
    }
  }, [])

  if (error) {
    throw error
  }

  return null
}
