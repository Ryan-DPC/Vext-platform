import { describe, it, expect } from 'vitest'
import { mount } from '@vue/test-utils'
import FadeImage from './FadeImage.vue'

describe('FadeImage', () => {
  it('stays hidden while there is no source (artwork still resolving)', () => {
    const wrapper = mount(FadeImage, { props: { src: null, alt: 'Game' } })
    const img = wrapper.get('img')
    expect(img.attributes('data-image-state')).toBe('empty')
    expect(img.attributes('src')).toBeUndefined()
    expect(img.attributes('alt')).toBe('')
  })

  it('stays hidden until loaded, then reveals the image and forwards the load event', async () => {
    const wrapper = mount(FadeImage, { props: { src: 'https://cdn.example/cover.jpg', alt: 'Game' } })
    const img = wrapper.get('img')
    expect(img.attributes('data-image-state')).toBe('loading')

    await img.trigger('load')

    expect(img.attributes('data-image-state')).toBe('loaded')
    expect(wrapper.emitted('load')).toHaveLength(1)
  })

  it('forwards errors so callers can swap in a fallback, which is revealed on its load', async () => {
    const wrapper = mount(FadeImage, { props: { src: 'https://cdn.example/broken.jpg' } })
    const img = wrapper.get('img')

    await img.trigger('error')
    expect(wrapper.emitted('error')).toHaveLength(1)
    expect(img.attributes('data-image-state')).toBe('loading')

    await img.trigger('load')
    expect(img.attributes('data-image-state')).toBe('loaded')
  })

  it('restarts the hidden state when the source changes', async () => {
    const wrapper = mount(FadeImage, { props: { src: null } })
    await wrapper.setProps({ src: 'https://cdn.example/cover.jpg' })
    expect(wrapper.get('img').attributes('data-image-state')).toBe('loading')
  })

  it('passes native attributes such as loading and class to the image', () => {
    const wrapper = mount(FadeImage, { props: { src: 'a.jpg' }, attrs: { loading: 'lazy', class: 'recent-logo' } })
    const img = wrapper.get('img')
    expect(img.attributes('loading')).toBe('lazy')
    expect(img.classes()).toContain('recent-logo')
    expect(img.classes()).toContain('fade-image')
  })
})
