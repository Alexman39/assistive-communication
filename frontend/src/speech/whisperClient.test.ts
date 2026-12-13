import { describe, expect, it, vi } from 'vitest'
import { pickMimeType } from './recorder'
import { MSG_NO_AUDIO, MSG_SERVER_DOWN, SttServiceError, createWhisperClient } from './whisperClient'

const json = (status: number, body: unknown = {}) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })

describe('whisperClient', () => {
  it('posts the recording and language as multipart form data', async () => {
    const fetchImpl = vi.fn(async (..._a: Parameters<typeof fetch>) => json(200, { text: 'Γεια', model: 'small' }))
    const client = createWhisperClient('', fetchImpl)
    const result = await client.transcribe(new Blob(['x'], { type: 'audio/ogg;codecs=opus' }), 'el-GR')
    expect(result.text).toBe('Γεια')
    const [url, init] = fetchImpl.mock.calls[0]
    expect(url).toBe('/api/stt')
    const form = init!.body as FormData
    expect(form.get('language')).toBe('el-GR')
    expect((form.get('audio') as File).name).toBe('recording.ogg')
  })

  it('reports an unreachable server when fetch rejects', async () => {
    const client = createWhisperClient('', async () => {
      throw new TypeError('Failed to fetch')
    })
    await expect(client.health()).rejects.toMatchObject({ kind: 'unreachable', message: MSG_SERVER_DOWN })
  })

  it.each([502, 503, 504])('treats proxy status %i as an unreachable server', async (status) => {
    const client = createWhisperClient('', async () => json(status))
    await expect(client.health()).rejects.toMatchObject({ kind: 'unreachable' })
  })

  it.each([
    [413, /πολύ μεγάλη/],
    [415, /δεν μπόρεσε να διαβάσει/],
    [422, /γλώσσα δεν υποστηρίζεται/],
    [500, /\(500\)/],
  ])('maps HTTP %i to a Greek message', async (status, msg) => {
    const client = createWhisperClient('', async () => json(status))
    const err = await client.transcribe(new Blob(['x']), 'el').catch((e) => e)
    expect(err).toBeInstanceOf(SttServiceError)
    expect(err.message).toMatch(msg)
  })

  it('explains an empty-audio rejection (400) instead of showing a status code', async () => {
    const fetchImpl = vi.fn(async () => new Response('{"detail":"Empty audio upload."}', { status: 400 }))
    const client = createWhisperClient('', fetchImpl as unknown as typeof fetch)
    await expect(client.transcribe(new Blob(['x']), 'el-GR')).rejects.toThrow(MSG_NO_AUDIO)
  })

  it('lets aborts propagate unchanged', async () => {
    const abort = new DOMException('aborted', 'AbortError')
    const client = createWhisperClient('', async () => {
      throw abort
    })
    await expect(client.health()).rejects.toBe(abort)
  })
})

describe('pickMimeType', () => {
  it('prefers webm/opus, falls back to mp4 (Safari)', () => {
    expect(pickMimeType(() => true)).toBe('audio/webm;codecs=opus')
    expect(pickMimeType((t) => t === 'audio/mp4')).toBe('audio/mp4')
    expect(pickMimeType(() => false)).toBeUndefined()
  })
})
