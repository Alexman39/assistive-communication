import { describe, expect, it, vi } from 'vitest'
import { createMediaRecorderFactory, meterValue, rms, toMicDevices } from './recorder'

describe('rms / meterValue', () => {
  it('is 0 for silence and 1/√2 for a full-scale sine', () => {
    expect(rms(new Float32Array(1024))).toBe(0)
    const sine = Float32Array.from({ length: 4800 }, (_, i) => Math.sin((2 * Math.PI * i) / 48))
    expect(rms(sine)).toBeCloseTo(Math.SQRT1_2, 3)
    expect(rms([])).toBe(0)
  })
  it('maps levels onto the meter and clamps at 1', () => {
    expect(meterValue(0)).toBe(0)
    expect(meterValue(0.1)).toBeCloseTo(0.5)
    expect(meterValue(0.9)).toBe(1)
  })
})

describe('toMicDevices', () => {
  it('keeps real audio inputs only, dropping Chrome pseudo-devices and outputs', () => {
    const d = (deviceId: string, kind: MediaDeviceKind, label = deviceId) => ({ deviceId, kind, label }) as MediaDeviceInfo
    expect(
      toMicDevices([d('default', 'audioinput'), d('communications', 'audioinput'), d('cam', 'audioinput', 'Webcam'), d('spk', 'audiooutput'), d('vid', 'videoinput')]),
    ).toEqual([{ deviceId: 'cam', label: 'Webcam' }])
  })
})

describe('createMediaRecorderFactory', () => {
  function fakeWindow(getUserMedia: (c: MediaStreamConstraints) => Promise<MediaStream>) {
    const track = { label: 'Default mic', stop: vi.fn(), addEventListener: vi.fn() }
    const stream = { getTracks: () => [track], getAudioTracks: () => [track] } as unknown as MediaStream
    class MR {
      static isTypeSupported = () => true
      state = 'inactive'
      mimeType = 'audio/webm;codecs=opus'
      start() {
        this.state = 'recording'
      }
      stop() {
        this.state = 'inactive'
      }
    }
    const gum = vi.fn(async (c: MediaStreamConstraints) => {
      await getUserMedia(c)
      return stream
    })
    const win = { MediaRecorder: MR, navigator: { mediaDevices: { getUserMedia: gum } } } as unknown as Window
    return { win, gum }
  }

  it('opens the chosen microphone exactly', async () => {
    const { win, gum } = fakeWindow(async () => ({}) as MediaStream)
    const h = await createMediaRecorderFactory(win)!.start({ deviceId: 'cam' })
    expect((gum.mock.calls[0][0].audio as MediaTrackConstraints).deviceId).toEqual({ exact: 'cam' })
    expect(h.usedFallback).toBe(false)
    expect(h.level()).toBeNull() // no Web Audio in this window: level unknown, not zero
  })

  it('falls back to the default microphone when the chosen one is missing', async () => {
    const missing = Object.assign(new Error('gone'), { name: 'OverconstrainedError' })
    const { win, gum } = fakeWindow(async (c) => {
      if ((c.audio as MediaTrackConstraints).deviceId) throw missing
      return {} as MediaStream
    })
    const h = await createMediaRecorderFactory(win)!.start({ deviceId: 'unplugged' })
    expect(gum).toHaveBeenCalledTimes(2)
    expect((gum.mock.calls[1][0].audio as MediaTrackConstraints).deviceId).toBeUndefined()
    expect(h.usedFallback).toBe(true)
  })

  it('does not hide a permission refusal behind the fallback', async () => {
    const denied = Object.assign(new Error('no'), { name: 'NotAllowedError' })
    const { win, gum } = fakeWindow(async () => {
      throw denied
    })
    await expect(createMediaRecorderFactory(win)!.start({ deviceId: 'cam' })).rejects.toBe(denied)
    expect(gum).toHaveBeenCalledTimes(1)
  })
})
