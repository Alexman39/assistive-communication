import { useCallback, useEffect, useState } from 'react'
import type { MicDevice, RecorderFactory } from '../speech/recorder'

/** Lists microphones and keeps the list current when devices are plugged in or removed. */
export function useMicDevices(recorder: RecorderFactory | null) {
  const [devices, setDevices] = useState<MicDevice[]>([])

  const refresh = useCallback(async () => {
    if (!recorder) return
    try {
      setDevices(await recorder.listDevices())
    } catch {
      setDevices([])
    }
  }, [recorder])

  useEffect(() => {
    if (!recorder) return
    // State is set only after the awaited device query, so this cannot cascade renders.
    // eslint-disable-next-line react/set-state-in-effect
    void refresh()
    return recorder.onDevicesChanged(() => void refresh())
  }, [recorder, refresh])

  return { devices, refresh }
}
