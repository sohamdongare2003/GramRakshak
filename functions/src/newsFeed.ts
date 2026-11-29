import { createHash } from 'node:crypto'
import { XMLParser } from 'fast-xml-parser'

export type OfficialNewsItem = {
  id: string
  title: string
  body: string
  articleUrl: string
  publishedAt: Date
}

const parser = new XMLParser({
  ignoreAttributes: true,
  removeNSPrefix: true,
  trimValues: true,
})

function decodeHtmlEntities(value: string) {
  return value
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&quot;/gi, '"')
    .replace(/&apos;/gi, "'")
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&#(\d+);/g, (_match, code: string) => {
      const codePoint = Number(code)
      return Number.isInteger(codePoint) && codePoint > 0 && codePoint <= 0x10ffff
        ? String.fromCodePoint(codePoint)
        : ''
    })
    .replace(/&#x([0-9a-f]+);/gi, (_match, code: string) => {
      const codePoint = Number.parseInt(code, 16)
      return Number.isInteger(codePoint) && codePoint > 0 && codePoint <= 0x10ffff
        ? String.fromCodePoint(codePoint)
        : ''
    })
}

function plainText(value: unknown, maximum: number) {
  if (typeof value !== 'string') return ''
  const cleaned = decodeHtmlEntities(value.replace(/<[^>]*>/g, ' '))
    .replace(/\s+/g, ' ')
    .trim()
  return Array.from(cleaned).slice(0, maximum).join('')
}

function safeArticleUrl(value: unknown) {
  if (typeof value !== 'string') return ''
  try {
    const url = new URL(value.trim())
    return url.protocol === 'https:' && url.hostname === 'pib.gov.in' ? url.toString() : ''
  } catch {
    return ''
  }
}

export function parsePibRss(xml: string, now = new Date()): OfficialNewsItem[] {
  const feed = parser.parse(xml)
  const feedItems = feed?.rss?.channel?.item
  const entries = Array.isArray(feedItems) ? feedItems : feedItems ? [feedItems] : []

  return entries
    .map((entry: Record<string, unknown>) => {
      const title = plainText(entry.title, 120)
      const articleUrl = safeArticleUrl(entry.link)
      if (title.length < 3 || !articleUrl) return null

      const body = plainText(entry.description, 1000)
      const dateValue = typeof entry.pubDate === 'string' ? Date.parse(entry.pubDate) : Number.NaN
      const publishedAt = Number.isFinite(dateValue) ? new Date(dateValue) : now
      const sourceKey = typeof entry.guid === 'string' ? entry.guid : articleUrl
      const id = createHash('sha256').update(`pib-india:${sourceKey}`).digest('hex')

      return {
        id,
        title,
        body: body || title,
        articleUrl,
        publishedAt,
      }
    })
    .filter((entry): entry is OfficialNewsItem => entry !== null)
    .slice(0, 20)
}
