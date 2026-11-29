import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { parsePibRss } from '../src/newsFeed.ts'

describe('official news feed parser', () => {
  it('parses and safely normalizes PIB RSS items', () => {
    const now = new Date('2026-11-01T00:00:00.000Z')
    const items = parsePibRss(`<?xml version="1.0" encoding="UTF-8"?>
      <rss><channel><item>
        <title>District &amp; village update</title>
        <description><![CDATA[<p>New services&nbsp;are available for residents.</p>]]></description>
        <link>https://pib.gov.in/PressReleasePage.aspx?PRID=123</link>
        <guid>official-story-123</guid>
        <pubDate>Sun, 01 Nov 2026 10:00:00 +0530</pubDate>
      </item></channel></rss>`, now)

    assert.equal(items.length, 1)
    assert.equal(items[0].title, 'District & village update')
    assert.equal(items[0].body, 'New services are available for residents.')
    assert.equal(items[0].articleUrl, 'https://pib.gov.in/PressReleasePage.aspx?PRID=123')
    assert.equal(items[0].publishedAt.toISOString(), '2026-11-01T04:30:00.000Z')
    assert.equal(items[0].id, parsePibRss(`<?xml version="1.0" encoding="UTF-8"?>
      <rss><channel><item>
        <title>District &amp; village update</title>
        <description><![CDATA[<p>New services&nbsp;are available for residents.</p>]]></description>
        <link>https://pib.gov.in/PressReleasePage.aspx?PRID=123</link>
        <guid>official-story-123</guid>
        <pubDate>Sun, 01 Nov 2026 10:00:00 +0530</pubDate>
      </item></channel></rss>`, now)[0].id)
  })

  it('ignores entries whose article links are not on the official PIB site', () => {
    const items = parsePibRss(`<rss><channel><item>
      <title>External link</title>
      <description>This should not be published.</description>
      <link>https://example.com/story</link>
    </item></channel></rss>`)

    assert.deepEqual(items, [])
  })
})
