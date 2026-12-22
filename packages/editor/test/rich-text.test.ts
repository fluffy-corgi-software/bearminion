// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest'
import {
  isSafeHref,
  markdownFromHtml,
  renderRichText,
  richLinkAt,
  sanitizeRichHtml,
  stripPlainRich,
  updateRichLink,
} from '../src/rich-text.js'

describe('renderRichText', () => {
  it('renders bold, italic, paragraphs, and line breaks', () => {
    expect(renderRichText('Hello **world**')).toBe('<p>Hello <strong>world</strong></p>')
    expect(renderRichText('A *kind* note')).toBe('<p>A <em>kind</em> note</p>')
    expect(renderRichText('***both***')).toBe('<p><strong><em>both</em></strong></p>')
    expect(renderRichText('one\ntwo')).toBe('<p>one<br>two</p>')
    expect(renderRichText('one\n\ntwo')).toBe('<p>one</p><p>two</p>')
  })

  it('renders inline code literally', () => {
    expect(renderRichText('Run `npm run dev` now')).toBe('<p>Run <code>npm run dev</code> now</p>')
    expect(renderRichText('`**not bold** [x](/y)`')).toBe('<p><code>**not bold** [x](/y)</code></p>')
    expect(renderRichText('`<script>`')).toBe('<p><code>&lt;script&gt;</code></p>')
    expect(renderRichText('one ` tick')).toBe('<p>one ` tick</p>')
    expect(renderRichText('empty `` pair')).toBe('<p>empty `` pair</p>')
    expect(renderRichText('- `pnpm dev`')).toBe('<ul><li><code>pnpm dev</code></li></ul>')
  })

  it('escapes raw HTML and drops unsafe links', () => {
    expect(renderRichText('<script>alert(1)</script>')).toBe('<p>&lt;script&gt;alert(1)&lt;/script&gt;</p>')
    expect(renderRichText('[click](javascript:alert(1))')).toBe('<p>click</p>')
    expect(renderRichText('[click](data:text/html,hi)')).toBe('<p>click</p>')
    expect(renderRichText('[x](https://evil.test/"><script>)')).toBe('<p>x</p>')
    expect(isSafeHref('javascript:alert(1)')).toBe(false)
  })

  it('draws each link through `href` when given, and leaves text that only looks like a link alone', () => {
    const toTop = (url: string) => `${url}#top`
    expect(renderRichText('See [us](/about?a=1&b=2) or `<a href="/x">`', { href: toTop })).toBe(
      '<p>See <a href="/about?a=1&amp;b=2#top">us</a> or <code>&lt;a href=&quot;/x&quot;&gt;</code></p>',
    )
    expect(renderRichText('[Team](/team)')).toBe('<p><a href="/team">Team</a></p>')
  })

  it('marks external links and leaves in-page links on the same tab', () => {
    expect(renderRichText('[docs](https://astro.build)')).toBe(
      '<p><a href="https://astro.build" target="_blank" rel="noopener noreferrer">docs</a></p>',
    )
    expect(renderRichText('[home](/about)')).toBe('<p><a href="/about">home</a></p>')
    expect(renderRichText('[contact](#contact)')).toBe('<p><a href="#contact">contact</a></p>')
    expect(renderRichText('[mail](mailto:hi@example.com)')).toBe('<p><a href="mailto:hi@example.com">mail</a></p>')
    expect(renderRichText('[docs](https://astro.build){new}')).toBe(
      '<p><a href="https://astro.build" data-new-tab="true" target="_blank" rel="noopener noreferrer">docs</a></p>',
    )
    expect(renderRichText('[docs](https://astro.build){same}')).toBe('<p><a href="https://astro.build" data-new-tab="false">docs</a></p>')
    expect(renderRichText('[home](/about){new}')).toBe(
      '<p><a href="/about" data-new-tab="true" target="_blank" rel="noopener noreferrer">home</a></p>',
    )
  })

  it('renders bulleted and numbered lists', () => {
    expect(renderRichText('- Alpha\n- Beta **bold**')).toBe('<ul><li>Alpha</li><li>Beta <strong>bold</strong></li></ul>')
    expect(renderRichText('1. One\n2. Two')).toBe('<ol><li>One</li><li>Two</li></ol>')
    expect(renderRichText('Intro\n\n- Alpha\n\nAfter')).toBe('<p>Intro</p><ul><li>Alpha</li></ul><p>After</p>')
  })
})

describe('markdownFromHtml', () => {
  it('round-trips the toolbar subset', () => {
    const samples = [
      'Plain sentence.',
      'Hello **world**',
      'A *kind* note',
      '***both***',
      'See [docs](https://astro.build) today',
      'Jump to [contact](#contact)',
      'line one\nline two',
      'first\n\nsecond',
      'Mix **bold** and *italic* in [a link](/about).',
      '- Alpha\n- Beta **bold**',
      '1. One\n2. Two',
      'Intro\n\n- Alpha\n\nAfter',
      'Run `npm run dev` and **save**',
      '- `content/` holds pages',
    ]
    for (const sample of samples) {
      expect(markdownFromHtml(renderRichText(sample))).toBe(sample)
    }
  })

  it('keeps code plain: no marks, backticks or line breaks inside it', () => {
    expect(markdownFromHtml('<p>Run <code><strong>npm</strong> run</code></p>')).toBe('Run `npm run`')
    expect(markdownFromHtml('<code>a`b</code>')).toBe('`ab`')
    expect(markdownFromHtml('<code>one<br>two</code>')).toBe('`one two`')
    expect(markdownFromHtml('<kbd>Ctrl</kbd>+<kbd>S</kbd>')).toBe('`Ctrl`+`S`')
  })

  it('serializes formatted DOM the browser produces', () => {
    expect(markdownFromHtml('<p>Hello <strong>there</strong></p>')).toBe('Hello **there**')
    expect(markdownFromHtml('<div>one</div><div>two</div>')).toBe('one\n\ntwo')
    expect(markdownFromHtml('a<br>b')).toBe('a\nb')
    expect(markdownFromHtml('<span style="font-weight: bold">Bold</span>')).toBe('**Bold**')
    expect(markdownFromHtml('<a href="javascript:alert(1)">nope</a>')).toBe('nope')
    expect(markdownFromHtml('<script>alert(1)</script>kept')).toBe('kept')
    expect(markdownFromHtml('<ul><li>Alpha</li><li>Beta <strong>x</strong></li></ul>')).toBe('- Alpha\n- Beta **x**')
    expect(markdownFromHtml('<ol><li>One</li><li>Two</li></ol>')).toBe('1. One\n2. Two')
    expect(markdownFromHtml('<h2>Nope</h2><p>Keep</p><img src="/x.png" alt="pic">')).toBe('Keep')
  })

  it('reads malformed and hostile HTML through the DOM', () => {
    expect(markdownFromHtml('<a title="x>y" href="/a">link</a>')).toBe('[link](/a)')
    expect(markdownFromHtml('<!-- note --><b>bold<i>both</b></i> tail')).toBe('**bold*both*** tail')
    expect(markdownFromHtml('<svg><g onload="alert(1)">x</g></svg>after')).toBe('after')
    expect(markdownFromHtml('Fish &amp; chips&nbsp;now')).toBe('Fish & chips now')
  })

  it('keeps nothing from pasted HTML but the subset', () => {
    const pasted =
      '<div onclick="steal()"><p style="color:red">Hi <a href="/x" onmouseover="x()">there</a></p><details open ontoggle="x()">d</details><object data="/evil.swf"></object></div>'
    const clean = sanitizeRichHtml(pasted)
    expect(clean).toBe('<p>Hi <a href="/x">there</a></p><p>d</p>')
    expect(clean).not.toMatch(/on\w+=|style=|object/)
  })

  it('strips pasted headings and images', () => {
    expect(sanitizeRichHtml('<h2>Nope</h2><p>Keep me</p><img src="/x.png"><ul><li>Listed</li></ul>')).toBe(
      '<p>Keep me</p><ul><li>Listed</li></ul>',
    )
    expect(stripPlainRich('# Nope\nKeep me\n![pic](/x.png)\n- Listed')).toBe('\nKeep me\n\n- Listed')
  })
})

describe('the links of a field, by their place among the rendered <a> elements', () => {
  /** What `richLinkAt` finds for every `<a>` the renderer draws, and nothing after the last one. */
  function expectSameLinks(markdown: string) {
    const drawn = [...renderRichText(markdown).matchAll(/<a href="([^"]*)"/g)].map((match) => match[1])
    const located: (string | undefined)[] = drawn.map((_, index) => richLinkAt(markdown, index)?.href)
    expect(located).toEqual(drawn)
    expect(richLinkAt(markdown, drawn.length)).toBeNull()
    return drawn
  }

  it('skips a link in inline code', () => {
    expect(expectSameLinks('Write `[a](/code)` to get [a](/real)')).toEqual(['/real'])
  })

  it('skips a link in bold italic, which is drawn as typed', () => {
    expect(expectSameLinks('***[a](/both)*** then [b](/real)')).toEqual(['/real'])
  })

  it.each([
    ['bold and italic', '**[a](/one)** and *[b](/two)* and [c](/three)'],
    ['an unsafe link', '[x](javascript:alert(1)) [b](/real)'],
    ['an unclosed backtick on an earlier line', 'one ` tick\n[a](/one) and ` here\n\n[b](/two)'],
    ['list items', '* see `[x](/code)`\n* a *[b](/one)*\n\n1. [c](/two)'],
    ['parentheses and flags', '[a](/one(1)){new} [b](https://example.com){same} [c](/three)'],
  ])('agrees with the renderer on %s', (_name, markdown) => {
    expect(expectSameLinks(markdown).length).toBeGreaterThan(0)
  })

  it('changes the link that was clicked, not the one written in code before it', () => {
    expect(updateRichLink('Write `[a](/code)` or **[b](/real)**', 0, { label: 'c', href: '/new', newTab: false })).toBe(
      'Write `[a](/code)` or **[c](/new)**',
    )
  })
})
