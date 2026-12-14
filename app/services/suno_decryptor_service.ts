import crypto from 'node:crypto'

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

const DEFAULT_HEADERS: Record<string, string> = {
  'User-Agent':
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
  'Referer': 'https://suno.com/',
  'Origin': 'https://suno.com',
}

export class SunoDecryptorService {
  async extractClipId(rawUrl: string): Promise<string> {
    const url = String(rawUrl || '').trim()
    if (!url) throw new SunoDecryptorError('Missing url parameter', 400)
    if (UUID_RE.test(url)) return url

    let m: RegExpMatchArray | null

    if ((m = url.match(/suno\.com\/song\/([0-9a-f-]{36})/i))) {
      return m[1]
    }

    if ((m = url.match(/suno\.com\/s\/([^/?#]+)/i))) {
      const shareCode = m[1]

      // 1) Coba redirect manual dulu
      const res = await fetch(`https://suno.com/s/${shareCode}`, {
        redirect: 'manual',
        headers: DEFAULT_HEADERS,
      })
      const loc = res.headers.get('location') || ''
      const lm = loc.match(/song\/([0-9a-f-]{36})/i)
      if (lm) return lm[1]

      // 2) Ikuti redirect sampai final URL
      const res2 = await fetch(`https://suno.com/s/${shareCode}`, {
        redirect: 'follow',
        headers: DEFAULT_HEADERS,
      })
      const fm = res2.url.match(/song\/([0-9a-f-]{36})/i)
      if (fm) return fm[1]

      // 3) Fallback: regex dari HTML
      const html = await res2.text()
      const hm = html.match(/song\/([0-9a-f-]{36})/i)
      if (hm) return hm[1]

      throw new SunoDecryptorError('Could not resolve share link', 400)
    }

    throw new SunoDecryptorError('Unrecognized Suno URL', 400)
  }

  async decryptClipAudio(
    clipId: string,
    customAudioUrl: string | null = null
  ): Promise<Uint8Array> {
    const mediaUrl = await this.resolveMediaUrl(clipId, customAudioUrl)

    console.log(`[Decrypt] Clip ${clipId} -> Fetching media from: ${mediaUrl}`)

    // 1) Fetch media
    const mediaRes = await fetch(mediaUrl, { headers: DEFAULT_HEADERS })
    if (!mediaRes.ok) {
      throw new SunoDecryptorError(
        `Media fetch failed with HTTP ${mediaRes.status} from ${mediaUrl}`,
        502
      )
    }

    const encBuffer = await mediaRes.arrayBuffer()
    const enc = new Uint8Array(encBuffer)

    // 2) Kalau sudah audio plaintext, langsung kembalikan
    if (this.isAudioData(enc)) {
      console.log(`[Decrypt] Media stream is already unencrypted audio (${enc.length} bytes).`)
      return enc
    }

    // 3) Minta hak dekripsi (Mango Rights)
    const rightsRes = await fetch('https://studio-api.prod.suno.com/api/mango/rights', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...DEFAULT_HEADERS,
      },
      body: JSON.stringify({
        content_params: { content_id: clipId, content_type: 'clip' },
      }),
    })

    const rights: any = await rightsRes.json()
    if (!rightsRes.ok) {
      throw new SunoDecryptorError(
        `Rights request failed (HTTP ${rightsRes.status}): ${JSON.stringify(rights)}`,
        502
      )
    }

    // 4) Turunkan kunci user dari token glt
    const sha256Key = async (token: string): Promise<CryptoKey> => {
      const hash = crypto.createHash('sha256').update(token, 'utf8').digest()
      return crypto.webcrypto.subtle.importKey('raw', hash, { name: 'AES-GCM' }, false, ['decrypt'])
    }

    const userKey = await sha256Key(rights.glt)

    const aesGcm = async (wrappedB64: string, aad: string): Promise<Uint8Array> => {
      const wrapped = new Uint8Array(Buffer.from(wrappedB64, 'base64'))
      const plain = await crypto.webcrypto.subtle.decrypt(
        {
          name: 'AES-GCM',
          iv: wrapped.slice(0, 12),
          additionalData: Buffer.from(aad, 'utf8'),
        },
        userKey,
        wrapped.slice(12)
      )
      return new Uint8Array(plain)
    }

    const contentKey = await aesGcm(rights.key, clipId)
    const contentIv = await aesGcm(rights.iv, clipId)

    // 5) Dekripsi konten audio AES-CTR
    const contentKeyBuffer = new ArrayBuffer(contentKey.byteLength)
    new Uint8Array(contentKeyBuffer).set(contentKey)
    const contentIvBuffer = new ArrayBuffer(contentIv.byteLength)
    new Uint8Array(contentIvBuffer).set(contentIv)
    const key = await crypto.webcrypto.subtle.importKey(
      'raw',
      contentKeyBuffer,
      { name: 'AES-CTR' },
      false,
      ['decrypt']
    )

    const decryptedBuf = await crypto.webcrypto.subtle.decrypt(
      { name: 'AES-CTR', counter: contentIvBuffer, length: 128 },
      key,
      enc
    )
    const decrypted = new Uint8Array(decryptedBuf)

    if (!this.isAudioData(decrypted)) {
      console.warn(
        `[Decrypt] Warning: Decrypted buffer header check did not match standard audio signature.`
      )
    }

    return decrypted
  }

  private async resolveMediaUrl(clipId: string, customAudioUrl: string | null): Promise<string> {
    if (customAudioUrl && !customAudioUrl.includes('forbidden')) {
      return customAudioUrl
    }

    try {
      const pageRes = await fetch(`https://suno.com/song/${clipId}`, {
        headers: DEFAULT_HEADERS,
      })
      if (pageRes.ok) {
        const page = await pageRes.text()
        const m = page.match(/https:\/\/d2lwuy8qc234o3\.cloudfront\.net[^"\\]+\.m4a/)
        if (m) return m[0]
      }
    } catch {
      // diabaikan, lanjut ke fallback
    }

    return `https://d2lwuy8qc234o3.cloudfront.net/1/clip/${clipId}.m4a`
  }

  private isAudioData(buf: Uint8Array): boolean {
    if (!buf || buf.length < 32) return false

    const isM4A = String.fromCharCode(buf[4], buf[5], buf[6], buf[7]) === 'ftyp'

    const isMP3 =
      String.fromCharCode(buf[0], buf[1], buf[2]) === 'ID3' ||
      (buf[0] === 0xff && (buf[1] & 0xe0) === 0xe0)

    return isM4A || isMP3
  }
}

export class SunoDecryptorError extends Error {
  status: number
  constructor(message: string, status = 500) {
    super(message)
    this.name = 'SunoDecryptorError'
    this.status = status
  }
}
