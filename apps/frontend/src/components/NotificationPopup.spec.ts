import { describe, it, expect, beforeEach, vi } from 'vitest'
import { mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import NotificationPopup from './NotificationPopup.vue'
import { useNotificationStore } from '../stores/notificationStore'

vi.mock('vue-router', () => ({ useRouter: () => ({ push: vi.fn() }) }))
vi.mock('axios', () => ({ default: { get: vi.fn(), post: vi.fn(), delete: vi.fn().mockResolvedValue({ data: {} }) } }))

describe('NotificationPopup', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    const store = useNotificationStore()
    store.notifications = [
      { id: 'a', title: 'A', message: 'a', type: 'info', read: true, timestamp: '2026-12-12T10:00:00Z' },
      { id: 'b', title: 'B', message: 'b', type: 'info', read: false, timestamp: '2026-12-11T10:00:00Z' }
    ]
    store.isPopupOpen = true
  })

  it('each notification has a trash button that deletes only that one', async () => {
    const store = useNotificationStore()
    const wrapper = mount(NotificationPopup)
    const buttons = wrapper.findAll('.notification-item .delete-btn')
    expect(buttons).toHaveLength(2)
    await buttons[0]!.trigger('click')
    expect(store.notifications.map((n) => n.id)).toEqual(['b'])
  })

  it('the header button deletes every notification', async () => {
    const store = useNotificationStore()
    const wrapper = mount(NotificationPopup)
    await wrapper.find('.clear-all-btn').trigger('click')
    expect(store.notifications).toEqual([])
    expect(wrapper.find('.empty-state').exists()).toBe(true)
  })

  it('closing the panel does not delete anything', async () => {
    const store = useNotificationStore()
    const wrapper = mount(NotificationPopup)
    await wrapper.find('.close-btn').trigger('click')
    expect(store.notifications).toHaveLength(2)
  })
})
