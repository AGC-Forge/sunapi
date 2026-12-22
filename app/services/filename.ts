export function sanitizeFilename(name: string | null | undefined): string {
  return (
    (name || 'suno_song')
      .replace(/[/\\?%*:|"<>]/g, '_')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 100) || 'suno_song'
  )
}

export function buildContentDisposition(filename: string): string {
  const asciiFallback =
    filename
      .replace(/[^\x20-\x7E]/g, '_')
      .replace(/["\\]/g, '_')
      .trim() || 'suno_song'

  const utf8Encoded = encodeURIComponent(filename).replace(
    /['()*]/g,
    (c) => '%' + c.charCodeAt(0).toString(16).toUpperCase()
  )

  return `attachment; filename="${asciiFallback}"; filename*=UTF-8''${utf8Encoded}`
}
