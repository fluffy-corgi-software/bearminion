import { afterEach, describe, expect, it } from 'vitest'
import { currentSlashPolicy, publicPath, setSlashPolicy, slashPolicy } from '../src/public-path.js'
import { serpUrl } from '../src/ui/forms/serp-preview.js'

afterEach(() => setSlashPolicy('always'))

describe('slashPolicy', () => {
  it('follows the rule @astrojs/sitemap applies to the same config', () => {
    expect(slashPolicy({})).toBe('always')
    expect(slashPolicy({ trailingSlash: 'ignore', build: { format: 'directory' } })).toBe('always')
    expect(slashPolicy({ trailingSlash: 'ignore', build: { format: 'file' } })).toBe('never')
    expect(slashPolicy({ trailingSlash: 'ignore', build: { format: 'preserve' } })).toBe('never')
    expect(slashPolicy({ trailingSlash: 'never', build: { format: 'directory' } })).toBe('never')
    expect(slashPolicy({ trailingSlash: 'always', build: { format: 'file' } })).toBe('always')
  })
})

describe('publicPath', () => {
  it('adds the slash under `always` and removes it under `never`, leaving the root alone', () => {
    expect(publicPath('/blog/first-post', 'always')).toBe('/blog/first-post/')
    expect(publicPath('/blog/first-post/', 'always')).toBe('/blog/first-post/')
    expect(publicPath('/de', 'always')).toBe('/de/')
    expect(publicPath('/blog/first-post/', 'never')).toBe('/blog/first-post')
    expect(publicPath('/', 'always')).toBe('/')
    expect(publicPath('/', 'never')).toBe('/')
  })

  it('changes only addresses on the site: links elsewhere, anchors and files stay, a query or hash is kept', () => {
    expect(publicPath('/about#team', 'always')).toBe('/about/#team')
    expect(publicPath('/about/?ref=nav', 'never')).toBe('/about?ref=nav')
    expect(publicPath('/#faq', 'always')).toBe('/#faq')
    expect(publicPath('#faq', 'always')).toBe('#faq')
    expect(publicPath('/files/menu.pdf', 'always')).toBe('/files/menu.pdf')
    expect(publicPath('https://example.com/about', 'always')).toBe('https://example.com/about')
    expect(publicPath('//cdn.example.com/x', 'always')).toBe('//cdn.example.com/x')
    expect(publicPath('mailto:hello@example.com', 'always')).toBe('mailto:hello@example.com')
    expect(publicPath('/404', 'always')).toBe('/404')
    expect(publicPath('/de/404/', 'always')).toBe('/de/404')
  })

  it('uses the policy last set, Astro’s defaults until then', () => {
    expect(currentSlashPolicy()).toBe('always')
    setSlashPolicy('never')
    expect(publicPath('/about/')).toBe('/about')
  })
})

describe('serpUrl', () => {
  it('shows the address in the form the site publishes', () => {
    expect(serpUrl('https://www.example.com/', 'blog/first-post')).toBe('example.com/blog/first-post/')
    expect(serpUrl('https://example.com', 'index')).toBe('example.com')
    expect(serpUrl('', 'about')).toBe('/about/')
    setSlashPolicy('never')
    expect(serpUrl('https://example.com', 'blog/first-post')).toBe('example.com/blog/first-post')
  })
})
