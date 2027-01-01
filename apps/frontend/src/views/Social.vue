<script setup lang="ts">
import { avatarSrc, onAvatarError } from '@/utils/avatar'
import { displayName, splitUsername } from '@/utils/username'
import { canInviteToGame, sendGameInvite } from '@/services/gameInvite'
import { wsConnected } from '@/services/native-socket'
import { currentGame } from '@/services/presenceTracker'
import { ref, onMounted, onUnmounted, computed, nextTick, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { useI18n } from 'vue-i18n'
import { useFriendsStore } from '../stores/friendsStore'
import { useToastStore } from '../stores/toastStore'
import { useGroupStore, type GroupMember, type GroupMessage } from '../stores/groupStore'
import { useChatStore } from '../stores/chatStore'
import { useUserStore } from '../stores/userStore'
import { usePresenceStore } from '../stores/presenceStore'
import { useAlertStore } from '../stores/alertStore'
import { useContextMenuStore, type ContextMenuItem } from '../stores/contextMenuStore'
import UserAutocomplete from '../components/UserAutocomplete.vue'
import FriendProfileModal from '../components/FriendProfileModal.vue'
import ChatPopup from '../components/ChatPopup.vue'
import UsernameLabel from '../components/UsernameLabel.vue'
import ChatMessageMedia from '../components/ChatMessageMedia.vue'
import ChatStickerPicker from '../components/ChatStickerPicker.vue'
import { useChatImageDraft } from '../composables/useChatImageDraft'
import { formatDuration, useVoiceRecorder } from '../composables/useVoiceRecorder'
import {
  CHAT_IMAGE_ACCEPT,
  chatMediaErrorMessage,
  sendGroupImage,
  sendGroupSticker,
  sendGroupVoice
} from '../services/chatMedia'

type SocialTab = 'friends' | 'requests' | 'groups'

const TYPING_EMIT_INTERVAL_MS = 1500
const TYPING_IDLE_STOP_MS = 2500

const { t } = useI18n()
const route = useRoute()
const router = useRouter()
const friendsStore = useFriendsStore()
const toastStore = useToastStore()
const groupStore = useGroupStore()
const presenceStore = usePresenceStore()

/** Own status picker: online or invisible (seen offline by friends), saved on the server. */
const statusMenuOpen = ref(false)
const statusPicker = ref<HTMLElement | null>(null)

const ownStatus = computed<'online' | 'in-game' | 'invisible' | 'reconnecting'>(() => {
  if (!wsConnected.value) return 'reconnecting'
  if (presenceStore.appearOffline) return 'invisible'
  return currentGame.value ? 'in-game' : 'online'
})

const ownStatusLabel = computed(() => {
  if (ownStatus.value === 'reconnecting') return t('social.status.reconnecting')
  if (ownStatus.value === 'in-game') return t('social.status.inGame', { game: currentGame.value?.name ?? '' })
  return ownStatus.value === 'invisible' ? t('social.status.invisible') : t('social.status.online')
})

const toggleStatusMenu = () => {
  statusMenuOpen.value = !statusMenuOpen.value
}

const chooseVisibility = async (appearOffline: boolean) => {
  statusMenuOpen.value = false
  try {
    await presenceStore.setAppearOffline(appearOffline)
  } catch {
    toastStore.error(t('social.status.changeFailed'))
  }
}

const closeStatusMenuOnOutsideClick = (event: MouseEvent) => {
  if (statusMenuOpen.value && statusPicker.value && !statusPicker.value.contains(event.target as Node)) {
    statusMenuOpen.value = false
  }
}
const chatStore = useChatStore()
const userStore = useUserStore()
const alertStore = useAlertStore()
const contextMenu = useContextMenuStore()
const activeTab = ref<SocialTab>(route.query.tab === 'groups' ? 'groups' : 'friends')
const searchQuery = ref('')
const addFriendQuery = ref('')
const isSearching = ref(false)
const showAddFriend = ref(false)
const addFriendPanel = ref<HTMLElement | null>(null)
const showCreateGroupModal = ref(false)
const newGroupName = ref('')
const newGroupDescription = ref('')
const groupMessage = ref('')
const groupMessagesContainer = ref<HTMLElement | null>(null)
const groupFileInput = ref<HTMLInputElement | null>(null)
const isSendingGroupMedia = ref(false)
const showGroupStickers = ref(false)
const { isRecording, elapsedMs, recorderError, start: startRecording, stop: stopRecording, cancel: cancelRecording } =
  useVoiceRecorder()
const {
  pendingImage,
  previewUrl,
  imageError,
  clearImage,
  onFileInputChange,
  onPaste,
  onDrop
} = useChatImageDraft()
const showGroupSidebar = ref(false)
const selectedFriendProfile = ref<any | null>(null)
const activeChatTarget = ref<any | null>(null)
const inviteFriendId = ref('')
const sentInviteFriendIds = ref<string[]>([])
const isGroupActionPending = ref(false)
let lastGroupTypingSentAt = 0
let groupTypingIdleTimer: ReturnType<typeof setTimeout> | null = null
let typingGroupId: string | null = null

watch(
  () => route.query.tab,
  (tab) => {
    if (tab === 'groups') {
      activeTab.value = 'groups'
    }
  }
)

watch(
  () => groupStore.activeGroupId,
  () => {
    inviteFriendId.value = ''
    sentInviteFriendIds.value = []
  }
)

const currentUserId = computed(() => String(userStore.user?.id || userStore.user?._id || ''))
const isActiveGroupOwner = computed(() => groupStore.activeGroup?.owner_id === currentUserId.value)

const friendIds = computed(() => new Set(friendsStore.friends.map((f: any) => String(f.id))))

const activeChatFriendId = computed(() => (activeChatTarget.value ? String(activeChatTarget.value.id) : null))

// Prefer the store entry so presence updates reach the open conversation header.
const activeChatFriend = computed(() => {
  const id = activeChatFriendId.value
  if (!id) return null
  return friendsStore.friends.find((f: any) => String(f.id) === id) ?? activeChatTarget.value
})

const invitableFriends = computed(() => {
  const memberIds = new Set((groupStore.activeGroup?.members ?? []).map(m => String(m.id)))
  return friendsStore.friends.filter((f: any) => !memberIds.has(String(f.id)))
})

const matchesQuery = (username: string, query: string) =>
  splitUsername(username).name.toLowerCase().includes(query) || username.toLowerCase().includes(query)

const filteredGroups = computed(() => {
  const q = searchQuery.value.trim().toLowerCase()
  if (!q) return groupStore.myGroups
  return groupStore.myGroups.filter(g => g.name.toLowerCase().includes(q))
})

const filteredFriends = computed(() => {
  const q = searchQuery.value.trim().toLowerCase()
  if (!q) return friendsStore.friends
  return friendsStore.friends.filter((f: any) => matchesQuery(f.username, q))
})

const filteredRequests = computed(() => {
  const q = searchQuery.value.trim().toLowerCase()
  if (!q) return friendsStore.friendRequests
  return friendsStore.friendRequests.filter((r: any) => matchesQuery(r.username, q))
})

const sortedGroupMembers = computed<GroupMember[]>(() => {
  const group = groupStore.activeGroup
  if (!group) return []
  const rank = (m: GroupMember) => {
    if (m.id === group.owner_id) return 0
    return m.status && m.status !== 'offline' ? 1 : 2
  }
  return [...group.members].sort((a, b) => rank(a) - rank(b) || a.username.localeCompare(b.username))
})

const groupTypingText = computed(() => {
  const users = groupStore.activeTypingUsers
  if (!users.length) return ''
  const names = users.map(u => splitUsername(u.username || '').name || u.username).filter(Boolean)
  if (names.length === 0) return ''
  if (names.length === 1) return t('social.chat.typingOne', { name: names[0] })
  if (names.length === 2) return t('social.chat.typingTwo', { first: names[0], second: names[1] })
  return t('social.chat.typingMany', { first: names[0], count: names.length - 1 })
})

const switchTab = (tab: SocialTab) => {
  activeTab.value = tab
  searchQuery.value = ''
}

const isSelf = (member: GroupMember) => member.id === currentUserId.value

const canAddAsFriend = (member: GroupMember) => !isSelf(member) && !friendIds.value.has(member.id)

const memberStatus = (member: GroupMember) => member.status || (member.is_online ? 'online' : 'offline')

const statusLabel = (status?: string) => {
  if (status === 'online') return t('social.status.online')
  if (status === 'in-game') return t('social.status.inGameShort')
  return t('social.status.offline')
}

const groupMembersLabel = (count: number) =>
  count === 1
    ? t('social.groups.membersCountOne', { count })
    : t('social.groups.membersCountMany', { count })

const handleOpenChat = (friend: any) => {
  if (!friend?.id) return
  const friendId = String(friend.id)
  if (activeTab.value !== 'friends') switchTab('friends')
  activeChatTarget.value = friend
  // The Social Hub has its own conversation panel: avoid a duplicate floating window for the same friend.
  if (String(chatStore.activeChatFriend?.id ?? '') === friendId) chatStore.closeChat()
}

const closeInlineChat = () => {
  activeChatTarget.value = null
}

const openGroupFromRoute = async (groupId: unknown) => {
  if (typeof groupId !== 'string' || !groupId) return
  if (activeTab.value !== 'groups') switchTab('groups')
  if (!groupStore.myGroups.some(g => g.id === groupId)) await groupStore.fetchMyGroups()
  if (groupStore.myGroups.some(g => g.id === groupId)) await groupStore.selectGroup(groupId)
  const query = { ...route.query }
  delete query.group
  void router.replace({ query })
}

const handleInvite = (friend: any) => {
  if (!sendGameInvite(friend)) {
    toastStore.info(t('social.invite.notInGame'))
    return
  }
  toastStore.success(t('social.toasts.inviteSent', { name: splitUsername(friend.username).name }))
}

const inviteTitle = computed(() =>
  currentGame.value ? t('social.invite.toGame', { game: currentGame.value.name }) : t('social.invite.notInGame')
)

const openProfile = (user: any) => {
  selectedFriendProfile.value = user
}

const openFriendMenu = (event: MouseEvent, friend: any) => {
  const items: ContextMenuItem[] = [
    { label: t('social.actions.viewProfile'), icon: 'fas fa-user', action: () => openProfile(friend) },
    {
      label: inviteTitle.value,
      icon: 'fas fa-gamepad',
      disabled: !canInviteToGame.value,
      action: () => handleInvite(friend)
    },
    { separator: true },
    {
      label: t('social.actions.removeFriend'),
      icon: 'fas fa-user-minus',
      danger: true,
      action: () => handleRemoveFriend(friend)
    }
  ]
  contextMenu.open(event, items)
}

const openAddFriend = async () => {
  if (activeTab.value !== 'friends') switchTab('friends')
  showAddFriend.value = true
  await nextTick()
  addFriendPanel.value?.querySelector('input')?.focus()
}

const toggleAddFriend = () => {
  if (showAddFriend.value) {
    showAddFriend.value = false
    addFriendQuery.value = ''
    return
  }
  void openAddFriend()
}

onMounted(async () => {
  document.addEventListener('mousedown', closeStatusMenuOnOutsideClick)
  if (!presenceStore.loaded) void presenceStore.load()
  await friendsStore.fetchFriends()
  await friendsStore.fetchFriendRequests()
  await groupStore.fetchMyGroups()
  groupStore.setupWebSocketListeners()
  await openGroupFromRoute(route.query.group)
})

watch(() => route.query.group, (groupId) => {
  void openGroupFromRoute(groupId)
})

const stopGroupTypingNow = (groupId: string | null = typingGroupId || groupStore.activeGroupId) => {
  if (groupTypingIdleTimer) {
    clearTimeout(groupTypingIdleTimer)
    groupTypingIdleTimer = null
  }
  if (groupId && lastGroupTypingSentAt > 0) {
    groupStore.sendStopTyping(groupId)
  }
  lastGroupTypingSentAt = 0
  typingGroupId = null
}

const onGroupMessageInput = () => {
  const groupId = groupStore.activeGroupId
  if (!groupId) return
  if (!groupMessage.value.trim()) {
    stopGroupTypingNow(groupId)
    return
  }
  const now = Date.now()
  if (typingGroupId !== groupId || now - lastGroupTypingSentAt >= TYPING_EMIT_INTERVAL_MS) {
    groupStore.sendTyping(groupId)
    lastGroupTypingSentAt = now
    typingGroupId = groupId
  }
  if (groupTypingIdleTimer) clearTimeout(groupTypingIdleTimer)
  groupTypingIdleTimer = setTimeout(() => {
    stopGroupTypingNow(groupId)
  }, TYPING_IDLE_STOP_MS)
}

onUnmounted(() => {
  document.removeEventListener('mousedown', closeStatusMenuOnOutsideClick)
  stopGroupTypingNow()
})

const handleAccept = async (requestId: string) => {
  try {
    await friendsStore.acceptFriendRequest(requestId)
    toastStore.success(t('social.toasts.requestAccepted'))
  } catch {
    toastStore.error(t('social.toasts.acceptError'))
  }
}

const handleReject = async (requestId: string) => {
  try {
    await friendsStore.rejectFriendRequest(requestId)
    toastStore.info(t('social.toasts.requestRejected'))
  } catch {
    toastStore.error(t('social.toasts.rejectError'))
  }
}

const handleAddFriend = async () => {
  const target = addFriendQuery.value.trim()
  if (!target || isSearching.value) return

  isSearching.value = true
  try {
    await friendsStore.sendFriendRequest(target)
    toastStore.success(t('social.toasts.requestSent', { name: splitUsername(target).name }))
    addFriendQuery.value = ''
    showAddFriend.value = false
  } catch (e: any) {
    toastStore.error(e.message || t('social.toasts.sendRequestError'))
  } finally {
    isSearching.value = false
  }
}

const handleCreateGroup = async () => {
  if (!newGroupName.value.trim()) {
    toastStore.error(t('social.toasts.groupNameRequired'))
    return
  }
  try {
    await groupStore.createGroup(newGroupName.value, newGroupDescription.value)
    toastStore.success(t('social.toasts.groupCreated'))
    newGroupName.value = ''
    newGroupDescription.value = ''
    showCreateGroupModal.value = false
  } catch (e: any) {
    toastStore.error(e.message || t('social.toasts.groupCreateError'))
  }
}

const scrollGroupToBottom = () => {
  if (groupMessagesContainer.value) {
    groupMessagesContainer.value.scrollTop = groupMessagesContainer.value.scrollHeight
  }
}

watch(() => groupStore.activeGroupId, (nextId, prevId) => {
  if (prevId && prevId !== nextId) {
    stopGroupTypingNow(prevId)
  }
  if (!nextId) {
    showGroupSidebar.value = false
  }
  clearImage()
  cancelRecording()
  showGroupStickers.value = false
  imageError.value = ''
  void nextTick(() => scrollGroupToBottom())
})

watch(() => groupStore.activeMessages.length, (nextLen, prevLen) => {
  if (nextLen > prevLen) {
    void nextTick(() => scrollGroupToBottom())
  }
})

const selectGroup = (groupId: string) => {
  groupStore.selectGroup(groupId)
}

const sendGroupMediaMessage = async (
  groupId: string,
  optimistic: Partial<GroupMessage>,
  send: () => Promise<GroupMessage>
) => {
  const tempId = 'temp-' + Date.now()
  groupStore.addOptimisticMessage(groupId, {
    id: tempId,
    group_id: groupId,
    user: {
      id: currentUserId.value,
      username: userStore.user?.username || t('social.me'),
      profile_pic: userStore.user?.profile_pic
    },
    content: '',
    created_at: new Date().toISOString(),
    pending: true,
    ...optimistic
  })
  await nextTick()
  scrollGroupToBottom()

  isSendingGroupMedia.value = true
  imageError.value = ''
  try {
    const saved = await send()
    groupStore.reconcileOptimisticMessage(groupId, tempId, saved)
  } catch (error) {
    groupStore.removeOptimisticMessage(groupId, tempId)
    imageError.value = chatMediaErrorMessage(error)
  } finally {
    isSendingGroupMedia.value = false
  }
}

const handleSendGroupImage = async (groupId: string, file: File, caption: string) => {
  try {
    await sendGroupMediaMessage(groupId, { content: caption, image_url: previewUrl.value }, () =>
      sendGroupImage(groupId, file, caption)
    )
  } finally {
    clearImage()
  }
}

const handleSendGroupSticker = async (stickerId: string) => {
  showGroupStickers.value = false
  const groupId = groupStore.activeGroupId
  if (!groupId || isSendingGroupMedia.value) return
  await sendGroupMediaMessage(groupId, { content: '', sticker_id: stickerId }, () =>
    sendGroupSticker(groupId, stickerId)
  )
}

const insertGroupEmoji = (emoji: string) => {
  groupMessage.value += emoji
  onGroupMessageInput()
}

const toggleGroupRecording = async () => {
  const groupId = groupStore.activeGroupId
  if (!groupId || isSendingGroupMedia.value) return
  if (!isRecording.value) {
    imageError.value = ''
    if (!(await startRecording())) imageError.value = recorderError.value
    return
  }
  const recording = await stopRecording()
  if (!recording) {
    imageError.value = recorderError.value
    return
  }
  const localUrl = URL.createObjectURL(recording.blob)
  try {
    await sendGroupMediaMessage(
      groupId,
      { content: '', audio_url: localUrl, audio_duration_ms: recording.durationMs },
      () => sendGroupVoice(groupId, recording.blob, recording.durationMs)
    )
  } finally {
    URL.revokeObjectURL(localUrl)
  }
}

const sendGroupMessage = async () => {
  const groupId = groupStore.activeGroupId
  if (!groupId || isSendingGroupMedia.value || isRecording.value) return
  const content = groupMessage.value.trim()

  if (pendingImage.value) {
    stopGroupTypingNow(groupId)
    groupMessage.value = ''
    await handleSendGroupImage(groupId, pendingImage.value, content)
    return
  }

  if (!content) return
  stopGroupTypingNow(groupId)
  groupMessage.value = ''
  groupStore.sendMessage(content)
}

const handleRemoveFriend = async (friend: any) => {
  const confirmed = await alertStore.showConfirm({
    title: t('social.confirm.removeFriendTitle'),
    message: t('social.confirm.removeFriendMessage', { username: friend.username }),
    type: 'warning',
    confirmText: t('social.confirm.removeFriendConfirm'),
    cancelText: t('social.common.cancel')
  })
  if (!confirmed) return
  try {
    await friendsStore.removeFriend(friend.id)
    if (activeChatFriendId.value === String(friend.id)) closeInlineChat()
    toastStore.success(t('social.toasts.friendRemoved', { name: splitUsername(friend.username).name }))
  } catch (e: any) {
    toastStore.error(e.response?.data?.message || t('social.toasts.removeFriendError'))
  }
}

const handleInviteToGroup = async () => {
  const group = groupStore.activeGroup
  if (!group || !inviteFriendId.value) return
  const targetId = inviteFriendId.value
  const friend = friendsStore.friends.find((f: any) => f.id === targetId)
  isGroupActionPending.value = true
  try {
    await groupStore.inviteMember(group.id, targetId)
    if (!sentInviteFriendIds.value.includes(targetId)) {
      sentInviteFriendIds.value.push(targetId)
    }
    toastStore.success(
      t('social.toasts.inviteLinkSent', {
        name: friend ? splitUsername(friend.username).name : t('social.fallbackFriend')
      })
    )
    inviteFriendId.value = ''
  } catch (e: any) {
    toastStore.error(e.message || t('social.toasts.addMemberError'))
  } finally {
    isGroupActionPending.value = false
  }
}

const handleLeaveGroup = async () => {
  const group = groupStore.activeGroup
  if (!group) return
  const confirmed = await alertStore.showConfirm({
    title: t('social.confirm.leaveGroupTitle'),
    message: t('social.confirm.leaveGroupMessage', { name: group.name }),
    type: 'warning',
    confirmText: t('social.confirm.leaveGroupConfirm'),
    cancelText: t('social.common.cancel')
  })
  if (!confirmed) return
  isGroupActionPending.value = true
  try {
    await groupStore.leaveGroup(group.id)
    showGroupSidebar.value = false
    toastStore.success(t('social.toasts.leftGroup', { name: group.name }))
  } catch (e: any) {
    toastStore.error(e.message || t('social.toasts.leaveGroupError'))
  } finally {
    isGroupActionPending.value = false
  }
}

const handleDeleteGroup = async () => {
  const group = groupStore.activeGroup
  if (!group) return
  const confirmed = await alertStore.showConfirm({
    title: t('social.confirm.deleteGroupTitle'),
    message: t('social.confirm.deleteGroupMessage', { name: group.name }),
    type: 'warning',
    confirmText: t('social.confirm.deleteGroupConfirm'),
    cancelText: t('social.common.cancel')
  })
  if (!confirmed) return
  isGroupActionPending.value = true
  try {
    await groupStore.deleteGroup(group.id)
    showGroupSidebar.value = false
    toastStore.success(t('social.toasts.groupDeleted', { name: group.name }))
  } catch (e: any) {
    toastStore.error(e.message || t('social.toasts.deleteGroupError'))
  } finally {
    isGroupActionPending.value = false
  }
}

const handleAddFriendFromGroup = async (member: GroupMember) => {
  try {
    await friendsStore.sendFriendRequest(member.username)
    toastStore.success(t('social.toasts.requestSent', { name: splitUsername(member.username).name }))
  } catch (e: any) {
    toastStore.error(e.message || t('social.toasts.sendRequestError'))
  }
}
</script>

<template>
  <div class="social-container">
    <!-- Background Glows -->
    <div class="bg-glow pink-glow"></div>
    <div class="bg-glow cyan-glow"></div>

    <div class="social-layout">
      
      <!-- Left Panel: Navigation & Lists -->
      <div class="glass-panel sidebar">
        <div class="panel-header">
          <h2>{{ t('social.title') }}</h2>
          <div ref="statusPicker" class="status-picker">
            <button
              type="button"
              class="user-status-toggle"
              aria-haspopup="menu"
              :aria-expanded="statusMenuOpen"
              :disabled="presenceStore.saving"
              @click="toggleStatusMenu"
            >
              <div class="status-dot" :class="ownStatus"></div>
              <span>{{ ownStatusLabel }}</span>
              <i class="fas fa-chevron-down"></i>
            </button>
            <div v-if="statusMenuOpen" class="status-menu" role="menu">
              <button
                type="button"
                role="menuitemradio"
                class="status-option"
                :aria-checked="!presenceStore.appearOffline"
                @click="chooseVisibility(false)"
              >
                <div class="status-dot online"></div>
                <div class="status-option-text">
                  <span>{{ t('social.status.online') }}</span>
                  <small>{{ t('social.status.onlineHint') }}</small>
                </div>
                <i v-if="!presenceStore.appearOffline" class="fas fa-check"></i>
              </button>
              <button
                type="button"
                role="menuitemradio"
                class="status-option"
                :aria-checked="presenceStore.appearOffline"
                @click="chooseVisibility(true)"
              >
                <div class="status-dot invisible"></div>
                <div class="status-option-text">
                  <span>{{ t('social.status.invisible') }}</span>
                  <small>{{ t('social.status.invisibleHint') }}</small>
                </div>
                <i v-if="presenceStore.appearOffline" class="fas fa-check"></i>
              </button>
            </div>
          </div>
        </div>

        <div class="nav-tabs">
          <button :class="{ active: activeTab === 'friends' }" @click="switchTab('friends')">
            <i class="fas fa-user-friends"></i> {{ t('social.tabs.friends') }}
            <span class="badge">{{ friendsStore.friends.length }}</span>
          </button>
          <button :class="{ active: activeTab === 'requests' }" @click="switchTab('requests')">
            <i class="fas fa-user-clock"></i> {{ t('social.tabs.requests') }}
            <span v-if="friendsStore.friendRequests.length > 0" class="badge alert">{{ friendsStore.friendRequests.length }}</span>
          </button>
          <button :class="{ active: activeTab === 'groups' }" @click="switchTab('groups')">
            <i class="fas fa-users"></i> {{ t('social.tabs.groups') }}
          </button>
        </div>

        <div class="search-row">
          <div class="search-box">
            <i class="fas fa-search"></i>
            <input v-model="searchQuery" :placeholder="t('social.filterPlaceholder')">
          </div>
          <button
            v-if="activeTab === 'friends'"
            type="button"
            class="btn-icon btn-icon-lg"
            :class="{ active: showAddFriend }"
            :title="showAddFriend ? t('social.common.close') : t('social.addFriend')"
            @click="toggleAddFriend"
          >
            <i :class="showAddFriend ? 'fas fa-times' : 'fas fa-user-plus'"></i>
          </button>
        </div>

        <transition name="collapse">
          <div v-if="activeTab === 'friends' && showAddFriend" ref="addFriendPanel" class="add-friend-inline">
            <UserAutocomplete
              v-model="addFriendQuery"
              :placeholder="t('social.usernameTagPlaceholder')"
              class="social-autocomplete"
              @select="handleAddFriend"
              @keyup.enter="handleAddFriend"
              @keyup.esc="toggleAddFriend"
            />
            <button
              type="button"
              class="btn-icon btn-icon-lg"
              :title="t('social.sendFriendRequest')"
              :disabled="isSearching || !addFriendQuery.trim()"
              @click="handleAddFriend"
            >
              <i v-if="!isSearching" class="fas fa-paper-plane"></i>
              <i v-else class="fas fa-spinner fa-spin"></i>
            </button>
          </div>
        </transition>

        <div class="list-content">
          <!-- Friends List -->
          <div v-if="activeTab === 'friends'" class="friends-list">
            <div v-if="friendsStore.loaded && friendsStore.friends.length === 0" class="empty-state">
              <i class="fas fa-user-friends"></i>
              <p>{{ t('social.empty.noFriends') }}</p>
              <button v-if="!showAddFriend" type="button" class="btn-ghost" @click="openAddFriend">
                <i class="fas fa-user-plus"></i> {{ t('social.addFriend') }}
              </button>
            </div>
            <div
              v-for="friend in filteredFriends"
              :key="friend.id"
              class="list-item friend-item"
              :class="{ active: activeChatFriendId === String(friend.id) }"
              @click="handleOpenChat(friend)"
              @contextmenu="openFriendMenu($event, friend)"
            >
              <div class="avatar-wrapper">
                <img :src="avatarSrc(friend.profile_pic)" :alt="friend.username" @error="onAvatarError">
                <div class="status-indicator" :class="friend.status"></div>
              </div>
              <div class="item-info">
                <div class="item-name">
                  <UsernameLabel :username="friend.username" />
                </div>
                <div v-if="friend.currentGame" class="rich-presence-pill">
                  {{ t('social.status.inGame', { game: friend.currentGame }) }}
                </div>
                <div class="item-status">{{ statusLabel(friend.status) }}</div>
              </div>
              <div class="item-actions" @click.stop>
                <button class="btn-icon" :title="inviteTitle" :disabled="!canInviteToGame" @click="handleInvite(friend)"><i class="fas fa-gamepad"></i></button>
                <button class="btn-icon btn-danger-icon" :title="t('social.actions.removeFriend')" @click="handleRemoveFriend(friend)"><i class="fas fa-user-minus"></i></button>
              </div>
            </div>
          </div>

          <!-- Requests List -->
          <div v-if="activeTab === 'requests'" class="requests-list">
            <div v-if="filteredRequests.length === 0" class="empty-state">
              {{ t('social.empty.noRequests') }}
            </div>
            <div v-for="req in filteredRequests" :key="req.request_id" class="list-item request-item">
              <div class="avatar-wrapper clickable-profile" @click="openProfile({ id: req.user_id, username: req.username, profile_pic: req.profile_pic })">
                <img :src="avatarSrc(req.profile_pic)" :alt="req.username" @error="onAvatarError">
              </div>
              <div class="item-info">
                <div class="item-name">
                  <UsernameLabel :username="req.username" />
                </div>
                <div class="item-status">{{ t('social.wantsToBeFriends') }}</div>
              </div>
              <div class="req-actions">
                <button class="btn-icon btn-accept" :title="t('social.actions.accept')" @click="handleAccept(req.request_id)"><i class="fas fa-check"></i></button>
                <button class="btn-icon btn-reject" :title="t('social.actions.decline')" @click="handleReject(req.request_id)"><i class="fas fa-times"></i></button>
              </div>
            </div>
          </div>

          <!-- Groups List - Modern Design -->
          <div v-if="activeTab === 'groups'" class="groups-list-modern">
            <div class="groups-top-actions">
              <button @click="showCreateGroupModal = true" class="btn-primary-modern">
                <i class="fas fa-plus-circle"></i>
                <span>{{ t('social.groups.newGroup') }}</span>
              </button>
            </div>
            
            <div v-if="filteredGroups.length === 0" class="empty-state-modern">
              <div class="empty-icon">
                <i class="fas fa-users"></i>
              </div>
              <h4>{{ t('social.empty.noGroupsTitle') }}</h4>
              <p>{{ t('social.empty.noGroupsSubtitle') }}</p>
            </div>
            
            <div v-else class="groups-grid">
              <div 
                v-for="group in filteredGroups" 
                :key="group.id" 
                class="group-card-modern"
                :class="{ 'active': groupStore.activeGroupId === group.id }"
                @click="selectGroup(group.id)"
              >
                <div class="group-card-header">
                  <div class="group-icon">
                    <img v-if="group.icon_url" :src="group.icon_url" alt="">
                    <i v-else class="fas fa-users"></i>
                  </div>
                  <div class="group-card-badge" v-if="groupStore.activeGroupId === group.id">
                    <i class="fas fa-check-circle"></i>
                  </div>
                </div>
                <div class="group-card-body">
                  <h4>{{ group.name }}</h4>
                  <div class="group-card-meta">
                    <span><i class="fas fa-user"></i> {{ group.members.length }}</span>
                    <span class="group-status">{{ t('social.groups.active') }}</span>
                  </div>
                </div>
              </div>
            </div>
          </div>

        </div>
      </div>

      <!-- Right Panel: Chat / Activity -->
      <div class="glass-panel main-panel">
        <div class="main-content-wrapper">
          <!-- Group Chat -->
          <div v-if="activeTab === 'groups' && groupStore.activeGroup" class="group-chat-panel">
            <div class="chat-header">
              <div class="chat-header-info">
                <h3>{{ groupStore.activeGroup.name }}</h3>
                <p>{{ groupMembersLabel(groupStore.activeGroup.members.length) }}</p>
              </div>
              <button class="btn-icon" :title="t('social.groups.membersTitle')" @click="showGroupSidebar = !showGroupSidebar">
                <i class="fas fa-users"></i>
              </button>
            </div>
            <div ref="groupMessagesContainer" class="chat-messages">
              <div v-for="msg in groupStore.activeMessages" :key="msg.id" class="message-item">
                <img :src="avatarSrc(msg.user.profile_pic)" class="msg-avatar" alt="" @error="onAvatarError">
                <div class="msg-content">
                  <div class="msg-header">
                    <span class="msg-username"><UsernameLabel :username="msg.user.username" /></span>
                    <span class="msg-time">{{ new Date(msg.created_at).toLocaleTimeString() }}</span>
                  </div>
                  <div
                    :class="['msg-text', {
                      'has-image': msg.image_url,
                      'is-sticker': msg.sticker_id && !msg.content,
                      pending: msg.pending
                    }]"
                  >
                    <ChatMessageMedia :message="msg" :image-max-height="260" :sticker-size="120" @loaded="scrollGroupToBottom" />
                    <div v-if="msg.content" class="msg-body-text">{{ msg.content }}</div>
                  </div>
                </div>
              </div>
            </div>
            <div v-if="groupTypingText" class="group-typing-indicator">
              <span>{{ groupTypingText }}</span>
            </div>
            <div class="group-input-area" @dragover.prevent @drop.prevent="onDrop">
              <div v-if="previewUrl && !isSendingGroupMedia" class="image-draft">
                <img :src="previewUrl" :alt="t('social.chat.imagePreviewAlt')" class="image-draft-thumb">
                <button type="button" class="image-draft-remove" :aria-label="t('social.chat.removeImage')" @click="clearImage">
                  ✕
                </button>
              </div>
              <p v-if="imageError" class="image-error">{{ imageError }}</p>
              <div v-if="isRecording" class="recording-bar">
                <span class="recording-dot"></span>
                <span class="recording-time">{{ t('social.chat.recording', { duration: formatDuration(elapsedMs) }) }}</span>
                <button type="button" class="btn-attach" :title="t('social.common.cancel')" @click="cancelRecording">
                  <i class="fas fa-trash"></i>
                </button>
                <button type="button" class="btn-send" :title="t('social.chat.sendVoice')" @click="toggleGroupRecording">
                  <i class="fas fa-paper-plane"></i>
                </button>
              </div>
              <div v-else class="chat-input-box">
                <ChatStickerPicker
                  v-if="showGroupStickers"
                  @select="handleSendGroupSticker"
                  @select-emoji="insertGroupEmoji"
                  @close="showGroupStickers = false"
                />
                <input
                  ref="groupFileInput"
                  type="file"
                  :accept="CHAT_IMAGE_ACCEPT"
                  class="file-input"
                  @change="onFileInputChange"
                >
                <button
                  type="button"
                  class="btn-attach"
                  :title="t('social.chat.sendImage')"
                  :disabled="isSendingGroupMedia"
                  @click="groupFileInput?.click()"
                >
                  <i class="fas fa-image"></i>
                </button>
                <button
                  type="button"
                  class="btn-attach"
                  :title="t('social.chat.stickersAndEmojis')"
                  :disabled="isSendingGroupMedia"
                  @click="showGroupStickers = !showGroupStickers"
                >
                  <i class="fas fa-face-smile"></i>
                </button>
                <input
                  v-model="groupMessage"
                  @input="onGroupMessageInput"
                  @keyup.enter="sendGroupMessage"
                  @paste="onPaste"
                  :placeholder="pendingImage ? t('social.chat.captionPlaceholder') : t('social.chat.messagePlaceholder')"
                  maxlength="1000"
                >
                <button
                  v-if="!groupMessage.trim() && !pendingImage"
                  type="button"
                  class="btn-send"
                  :title="t('social.chat.voiceMessage')"
                  :disabled="isSendingGroupMedia"
                  @click="toggleGroupRecording"
                >
                  <i class="fas fa-microphone"></i>
                </button>
                <button
                  v-else
                  type="button"
                  class="btn-send"
                  :title="t('social.chat.sendMessage')"
                  :disabled="isSendingGroupMedia || (!groupMessage.trim() && !pendingImage)"
                  @click="sendGroupMessage"
                >
                  <i class="fas fa-paper-plane"></i>
                </button>
              </div>
            </div>
          </div>
          
          <!-- Direct Message -->
          <ChatPopup
            v-else-if="activeTab === 'friends' && activeChatFriend"
            :key="activeChatFriend.id"
            :friend="activeChatFriend"
            embedded
            @close="closeInlineChat"
          />

          <!-- Empty State -->
          <div v-else class="empty-chat-state">
            <div class="icon-circle">
              <i class="fas fa-comments"></i>
            </div>
            <h2>{{ activeTab === 'groups' ? t('social.empty.selectGroupTitle') : t('social.empty.selectConversationTitle') }}</h2>
            <p>{{ activeTab === 'groups' ? t('social.empty.selectGroupSubtitle') : t('social.empty.selectConversationSubtitle') }}</p>
          </div>
        </div>

        <!-- Group Sidebar Panel -->
        <transition name="slide-left">
          <div v-if="showGroupSidebar && groupStore.activeGroup" class="group-sidebar-panel">
            <div class="sidebar-header">
              <h3>{{ t('social.groups.membersTitle') }}</h3>
              <button @click="showGroupSidebar = false" class="btn-icon-sm" :title="t('social.common.close')">
                <i class="fas fa-times"></i>
              </button>
            </div>
            <div class="sidebar-content">
              <div v-for="member in sortedGroupMembers" :key="member.id" class="member-item">
                <div class="avatar-wrapper avatar-sm clickable-profile" @click="openProfile(member)">
                  <img :src="avatarSrc(member.profile_pic)" :alt="member.username" @error="onAvatarError">
                  <div class="status-indicator" :class="memberStatus(member)"></div>
                </div>
                <div class="member-info">
                  <div class="member-name clickable-profile" @click="openProfile(member)">
                    <UsernameLabel :username="member.username" />
                    <i v-if="member.id === groupStore.activeGroup.owner_id" class="fas fa-crown owner-icon" :title="t('social.groups.owner')"></i>
                    <span v-if="isSelf(member)" class="self-label">{{ t('social.groups.youLabel') }}</span>
                  </div>
                  <div class="item-status">{{ member.current_game ? t('social.status.inGame', { game: member.current_game }) : statusLabel(memberStatus(member)) }}</div>
                </div>
                <button
                  v-if="canAddAsFriend(member)"
                  type="button"
                  class="btn-icon"
                  :title="t('social.addFriend')"
                  @click="handleAddFriendFromGroup(member)"
                >
                  <i class="fas fa-user-plus"></i>
                </button>
              </div>
            </div>
            <div class="sidebar-actions">
              <div class="invite-row">
                <select v-model="inviteFriendId" class="invite-select" :disabled="invitableFriends.length === 0">
                  <option value="" disabled>{{ invitableFriends.length ? t('social.groups.invitePlaceholder') : t('social.groups.noInvitableFriends') }}</option>
                  <option v-for="friend in invitableFriends" :key="friend.id" :value="friend.id">
                    {{ sentInviteFriendIds.includes(String(friend.id)) ? `${displayName(friend.username)} (${t('social.groupInvite.sentBadge')})` : displayName(friend.username) }}
                  </option>
                </select>
                <button class="btn-icon" :title="t('social.groups.inviteAction')" :disabled="!inviteFriendId || isGroupActionPending" @click="handleInviteToGroup">
                  <i class="fas fa-user-plus"></i>
                </button>
              </div>
              <button v-if="isActiveGroupOwner" class="btn-danger-wide" :disabled="isGroupActionPending" @click="handleDeleteGroup">
                <i class="fas fa-trash"></i> {{ t('social.groups.deleteGroup') }}
              </button>
              <button v-else class="btn-danger-wide" :disabled="isGroupActionPending" @click="handleLeaveGroup">
                <i class="fas fa-sign-out-alt"></i> {{ t('social.groups.leaveGroup') }}
              </button>
            </div>
          </div>
        </transition>
      </div>

    </div>
  </div>

  <!-- Create Group Modal -->
  <teleport to="body">
    <transition name="fade">
      <div v-if="showCreateGroupModal" class="modal-overlay" @click="showCreateGroupModal = false">
        <div class="modal-content" @click.stop>
          <div class="modal-header">
            <h3>{{ t('social.createGroupModal.title') }}</h3>
            <button @click="showCreateGroupModal = false" class="btn-close">
              <i class="fas fa-times"></i>
            </button>
          </div>
          <div class="modal-body">
            <div class="form-group">
              <label>{{ t('social.createGroupModal.nameLabel') }}</label>
              <input v-model="newGroupName" :placeholder="t('social.createGroupModal.namePlaceholder')" class="form-input">
            </div>
            <div class="form-group">
              <label>{{ t('social.createGroupModal.descriptionLabel') }}</label>
              <textarea v-model="newGroupDescription" :placeholder="t('social.createGroupModal.descriptionPlaceholder')" class="form-textarea"></textarea>
            </div>
          </div>
          <div class="modal-footer">
            <button @click="showCreateGroupModal = false" class="btn-secondary">{{ t('social.common.cancel') }}</button>
            <button @click="handleCreateGroup" class="btn-primary">{{ t('social.createGroupModal.submit') }}</button>
          </div>
        </div>
      </div>
    </transition>
  </teleport>
  <FriendProfileModal
    :friend="selectedFriendProfile"
    inline-chat
    @close="selectedFriendProfile = null"
    @open-chat="handleOpenChat"
  />
</template>

<style scoped>
/* Variables */
:root {
  --neon-pink: #ff7eb3;
  --neon-cyan: #7afcff;
  --neon-pink: #ff7eb3;
  --neon-cyan: #7afcff;
  --glass-bg: var(--glass-bg);
}

.social-container {
  height: 100%; 
  width: 100%;
  position: relative; 
  overflow: hidden;
  background-color: transparent; /* Use global background */
  color: var(--text-primary);
  padding: 20px;
  display: flex;
  flex-direction: column;
}

/* Local glows removed in favor of global MainLayout glows */

.social-layout {
  display: flex; /* Changed to flex to support dynamic sidebar */
  gap: 24px;
  flex: 1;
  min-height: 0; /* Important for nested flex scrolling */
  position: relative; 
  z-index: 1;
}

.sidebar {
  width: 400px;
  flex-shrink: 0;
}

.glass-panel {
  background: var(--glass-bg);
  backdrop-filter: blur(20px);
  border: 1px solid var(--glass-border);
  border-radius: 24px;
  overflow: hidden;
  display: flex; flex-direction: column;
  /* Keep the blurred panel on its own stable compositor layer so hover repaints inside it do not flicker. */
  transform: translateZ(0);
  isolation: isolate;
}

/* Sidebar */
.panel-header {
  padding: 24px; border-bottom: 1px solid var(--glass-border);
  display: flex; justify-content: space-between; align-items: center;
}
.panel-header h2 { margin: 0; font-size: 1.4rem; }

.status-picker { position: relative; }
.user-status-toggle {
  display: flex; align-items: center; gap: 8px;
  background: var(--glass-border); padding: 6px 12px; border-radius: 20px;
  font-size: 0.85rem; cursor: pointer; border: none; color: inherit; font-family: inherit;
}
.user-status-toggle:disabled { opacity: 0.6; cursor: progress; }
.user-status-toggle i { font-size: 0.7rem; }
.status-dot { width: 8px; height: 8px; border-radius: 50%; background: #555; flex-shrink: 0; }
.status-dot.online { background: #00ff00; box-shadow: 0 0 8px #00ff00; }
.status-dot.in-game { background: #38bdf8; box-shadow: 0 0 8px #38bdf8; }
.status-dot.invisible { background: transparent; border: 2px solid #888; width: 6px; height: 6px; }
.status-dot.reconnecting { background: #f5a623; box-shadow: 0 0 8px #f5a623; }
.status-menu {
  position: absolute; top: calc(100% + 6px); right: 0; z-index: 20; min-width: 260px;
  display: flex; flex-direction: column; padding: 6px; border-radius: 12px;
  background: var(--bg-secondary, #1b1622); border: 1px solid var(--glass-border);
  box-shadow: 0 10px 30px rgba(0, 0, 0, 0.45);
}
.status-option {
  display: flex; align-items: center; gap: 10px; width: 100%; padding: 8px 10px;
  background: transparent; border: none; border-radius: 8px; color: inherit;
  font-family: inherit; text-align: left; cursor: pointer;
}
.status-option:hover { background: var(--glass-border); }
.status-option-text { display: flex; flex-direction: column; flex: 1; font-size: 0.85rem; }
.status-option-text small { color: #888; font-size: 0.75rem; }
.status-option .fa-check { font-size: 0.75rem; color: var(--accent-primary, #ff7eb3); }

.nav-tabs {
  display: flex; padding: 16px 16px 0; gap: 6px;
  border-bottom: 1px solid var(--glass-border);
  overflow-x: auto;
  flex-wrap: nowrap;
  /* Hide scrollbar */
  scrollbar-width: none; /* Firefox */
  -ms-overflow-style: none; /* IE/Edge */
}
.nav-tabs::-webkit-scrollbar {
  display: none; /* Chrome/Safari */
}
.nav-tabs button {
  background: none; border: none; color: var(--text-secondary);
  padding: 0 8px 16px; font-weight: 600; cursor: pointer;
  position: relative; display: flex; align-items: center; gap: 6px;
  white-space: nowrap; flex-shrink: 0; font-size: 0.85rem;
}
.nav-tabs button.active { color: #ff7eb3; }
.nav-tabs button.active::after {
  content: ''; position: absolute; bottom: -1px; left: 0; width: 100%; height: 2px;
  background: #ff7eb3; box-shadow: 0 0 10px #ff7eb3;
}

.badge {
  background: rgba(255,255,255,0.1); font-size: 0.7rem; padding: 2px 6px; border-radius: 4px;
}
.badge.alert { background: #ff7eb3; color: white; }

.search-row {
  display: flex; align-items: center; gap: 8px;
  margin: 20px 24px 12px;
}
.search-box {
  flex: 1; position: relative;
}
.search-box input {
  width: 100%; padding: 10px 10px 10px 35px;
  background: var(--glass-bg); border: 1px solid var(--glass-border);
  border-radius: 8px; color: var(--text-primary);
}
.search-box i { position: absolute; left: 12px; top: 50%; transform: translateY(-50%); color: #555; }

.list-content { flex: 1; overflow-y: auto; padding: 0 16px; }

.list-item {
  display: flex; align-items: center; gap: 12px;
  padding: 12px; border-radius: 12px;
  transition: background-color 0.2s; margin-bottom: 4px;
}
.list-item:hover { background: var(--glass-border); }
.friend-item { cursor: pointer; }
.friend-item.active { background: rgba(255, 126, 179, 0.12); }

.avatar-wrapper { position: relative; width: 42px; height: 42px; }
.avatar-wrapper img { width: 100%; height: 100%; border-radius: 50%; object-fit: cover; }
.status-indicator {
  position: absolute; bottom: 0; right: 0; width: 10px; height: 10px;
  border-radius: 50%; border: 2px solid #1e1928;
}
.status-indicator.online { background: #00ff00; }
.status-indicator.offline { background: #555; }
.status-indicator.in-game { background: #ff7eb3; }

.item-info { flex: 1; overflow: hidden; }
.item-name { font-weight: 600; font-size: 0.95rem; }
.item-status { font-size: 0.8rem; color: #777; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }

.item-actions { display: flex; gap: 8px; opacity: 0; transition: opacity 0.2s; }
.list-item:hover .item-actions { opacity: 1; }

.btn-icon {
  width: 32px; height: 32px; border-radius: 8px; flex-shrink: 0;
  background: var(--glass-border); border: none; color: var(--text-primary);
  cursor: pointer; display: flex; align-items: center; justify-content: center;
  transition: background 0.2s, color 0.2s;
}
.btn-icon:hover:not(:disabled),
.btn-icon.active { background: #ff7eb3; color: white; }
.btn-icon:disabled { opacity: 0.5; cursor: not-allowed; }
.btn-icon-lg { width: 38px; height: 38px; }

.clickable-profile { cursor: pointer; }

.add-friend-inline {
  display: flex; align-items: center; gap: 8px;
  margin: 0 24px 12px;
}
.btn-ghost {
  display: inline-flex; align-items: center; gap: 8px;
  padding: 8px 14px; border-radius: 8px; border: none;
  background: var(--glass-border); color: var(--text-primary);
  font-weight: 600; cursor: pointer; transition: background 0.2s;
}
.btn-ghost:hover { background: #ff7eb3; color: white; }
.btn-ghost i { font-size: 0.9rem; opacity: 1; }

/* Requests */
.avatar-wrapper.avatar-sm { width: 36px; height: 36px; flex-shrink: 0; }
.req-actions { display: flex; gap: 8px; }

/* Empty States */
.empty-state {
  text-align: center; padding: 40px 20px; color: #777;
  display: flex; flex-direction: column; align-items: center; gap: 15px;
}
.empty-state i { font-size: 2rem; opacity: 0.5; }

/* Main Panel */
.main-panel {
  flex: 1; /* Take remaining space */
  min-width: 0; /* Prevent flex overflow */
  display: flex; 
  flex-direction: row; /* Horizontal layout for Chat + Sidebar */
  overflow: hidden; /* Clip nested borders */
  align-items: stretch; /* Full height */
}

.main-content-wrapper {
  flex: 1;
  display: flex;
  flex-direction: column;
  min-width: 0;
  width: 100%; /* Ensure it takes full width when sidebar is hidden */
  align-items: stretch;
  justify-content: center; /* For empty state */
}

/* Ensure empty state centers properly */
.empty-chat-state { 
  margin: auto; 
  max-width: 400px; 
  color: var(--text-secondary); 
  text-align: center;
}

.icon-circle {
  width: 80px; height: 80px; border-radius: 50%;
  background: rgba(255,255,255,0.05);
  display: flex; align-items: center; justify-content: center;
  margin: 0 auto 24px;
}
.icon-circle i { font-size: 2.5rem; color: #ff7eb3; }
.empty-chat-state h2 { color: var(--text-primary); margin-bottom: 10px; }
.social-autocomplete {
    flex: 1;
}
:deep(.autocomplete-input) {
  width: 100%; padding: 10px 12px;
  background: var(--glass-bg); border: 1px solid var(--glass-border);
  border-radius: 8px; color: var(--text-primary);
}
.hint-text {
  font-size: 0.85rem; color: #777; text-align: center;
}

/* Groups UI */
.groups-header {
  display: flex; justify-content: space-between; align-items: center;
  padding: 12px; border-bottom: 1px solid var(--glass-border);
}
.btn-create-group {
  flex: 1; background: #ff7eb3; color: white; border: none;
  padding: 10px 16px; border-radius: 8px; cursor: pointer;
  font-weight: 600; display: flex; align-items: center; justify-content: center; gap: 8px;
}
.btn-create-group:hover { background: #ff5a9e; }
.btn-icon-only {
  width: 40px; height: 40px; border-radius: 8px;
  background: var(--glass-border); border: none; color: var(--text-primary);
  cursor: pointer; display: flex; align-items: center; justify-content: center;
}
.btn-icon-only:hover { background: rgba(255,255,255,0.1); }
.item-badge {
  background: #ff7eb3; border-radius: 50%; width: 8px; height: 8px;
}

/* Group Chat Panel */
.group-chat-panel {
  display: flex; flex-direction: column; height: 100%;
}
.chat-header {
  padding: 20px; border-bottom: 1px solid var(--glass-border);
  display: flex; justify-content: space-between; align-items: center;
}
.chat-header-info h3 { margin: 0; font-size: 1.2rem; }
.chat-header-info p { margin: 5px 0 0; font-size: 0.85rem; color: #777; }
.chat-messages {
  flex: 1; overflow-y: auto; padding: 20px;
  display: flex; flex-direction: column; gap: 15px;
}
.message-item {
  display: flex; gap: 12px; align-items: flex-start;
}
.msg-avatar {
  width: 36px; height: 36px; border-radius: 50%; flex-shrink: 0;
}
.msg-content { flex: 1; }
.msg-header {
  display: flex; justify-content: space-between; align-items: baseline;
  margin-bottom: 5px;
}
.msg-username { font-weight: 600; font-size: 0.9rem; color: #ff7eb3; }
.msg-time { font-size: 0.75rem; color: #777; }
.msg-text {
  background: var(--glass-bg); border: 1px solid var(--glass-border);
  padding: 10px 14px; border-radius: 12px; font-size: 0.9rem;
  width: fit-content;
  max-width: 100%;
}
.msg-text.has-image {
  padding: 6px;
  display: flex;
  flex-direction: column;
  gap: 6px;
}
.msg-text.has-image .msg-body-text {
  padding: 0 4px 2px;
}
.msg-text.is-sticker {
  background: transparent;
  border: none;
  padding: 0;
}
.msg-text.pending {
  opacity: 0.6;
}
.group-input-area {
  padding: 16px 20px;
  border-top: 1px solid var(--glass-border);
  display: flex;
  flex-direction: column;
  gap: 10px;
}
.chat-input-box {
  position: relative;
  display: flex;
  align-items: center;
  gap: 10px;
}
.chat-input-box input {
  flex: 1; padding: 12px 16px; background: var(--glass-bg);
  border: 1px solid var(--glass-border); border-radius: 20px;
  color: var(--text-primary);
}
.file-input {
  display: none;
}
.btn-attach {
  width: 38px;
  height: 38px;
  border-radius: 10px;
  border: none;
  background: var(--glass-border);
  color: var(--text-primary);
  cursor: pointer;
  display: flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
  transition: background 0.2s, color 0.2s;
}
.btn-attach:hover:not(:disabled) {
  background: #ff7eb3;
  color: white;
}
.btn-attach:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}
.image-draft {
  position: relative;
  display: inline-block;
  width: fit-content;
}
.image-draft-thumb {
  display: block;
  max-height: 96px;
  max-width: 180px;
  border-radius: 10px;
  object-fit: cover;
  border: 1px solid var(--glass-border);
}
.image-draft-remove {
  position: absolute;
  top: -6px;
  right: -6px;
  width: 22px;
  height: 22px;
  border: none;
  border-radius: 50%;
  background: #ff5c7a;
  color: #fff;
  font-size: 0.7rem;
  cursor: pointer;
  display: flex;
  align-items: center;
  justify-content: center;
}
.image-error {
  margin: 0;
  font-size: 0.8rem;
  color: #ff6b81;
}
.recording-bar {
  display: flex;
  align-items: center;
  gap: 12px;
}
.recording-dot {
  width: 10px;
  height: 10px;
  border-radius: 50%;
  background: #ff3b5c;
  animation: recording-pulse 1s ease-in-out infinite;
}
.recording-time {
  flex: 1;
  font-size: 0.9rem;
  color: var(--text-primary);
  font-variant-numeric: tabular-nums;
}
@keyframes recording-pulse {
  0%, 100% { opacity: 1; }
  50% { opacity: 0.3; }
}
.group-typing-indicator {
  padding: 4px 20px 6px;
  font-size: 0.8rem;
  font-style: italic;
  color: var(--text-secondary);
}
.btn-send {
  width: 46px; height: 46px; border-radius: 50%; flex-shrink: 0;
  background: #ff7eb3; border: none; color: white; cursor: pointer;
  display: flex; align-items: center; justify-content: center;
}
.btn-send:hover:not(:disabled) { background: #ff5a9e; }
.btn-send:disabled { opacity: 0.5; cursor: not-allowed; }

/* Group Sidebar Panel */
.group-sidebar-panel {
  position: relative; 
  width: 300px;
  flex-shrink: 0;
  display: flex; flex-direction: column;
  border-left: 1px solid var(--glass-border);
  /* border-radius removed as it triggers on right side of main panel */
  background: rgba(0,0,0,0.2); /* Slightly darker to distinguish */
  height: 100%; 
}
.sidebar-header {
  padding: 20px; border-bottom: 1px solid var(--glass-border);
  display: flex; justify-content: space-between; align-items: center;
}
.sidebar-header h3 { margin: 0; font-size: 1.1rem; }
.btn-icon-sm {
  width: 32px; height: 32px; border-radius: 50%;
  background: var(--glass-border); border: none; color: var(--text-primary);
  cursor: pointer;
}
.btn-icon-sm:hover { background: #ff7eb3; color: white; }
.sidebar-content {
  flex: 1; overflow-y: auto; padding: 10px;
}
.member-item {
  display: flex; align-items: center; gap: 10px;
  padding: 10px; border-radius: 8px;
  transition: background 0.2s;
}
.member-item:hover { background: var(--glass-border); }
.member-info { flex: 1; min-width: 0; }
.member-name {
  display: flex; align-items: center; gap: 6px;
  font-size: 0.9rem; font-weight: 500; min-width: 0;
}
.owner-icon { color: #ff7eb3; font-size: 0.75rem; }
.self-label { color: var(--text-secondary); font-size: 0.8rem; font-weight: 400; }
.sidebar-actions {
  display: flex; flex-direction: column; gap: 10px;
  padding: 12px; border-top: 1px solid var(--glass-border);
}
.invite-row { display: flex; gap: 8px; align-items: center; }
.invite-select {
  flex: 1; min-width: 0; padding: 8px; border-radius: 8px;
  background: rgba(0,0,0,0.3); color: var(--text-primary);
  border: 1px solid var(--glass-border);
}
.btn-danger-wide {
  width: 100%; padding: 10px; border-radius: 8px; border: none; cursor: pointer;
  background: rgba(255,82,82,0.15); color: #ff6b6b; font-weight: 600;
}
.btn-danger-wide:hover:not(:disabled) { background: #ff5252; color: white; }
.btn-danger-wide:disabled { opacity: 0.5; cursor: not-allowed; }
.btn-icon.btn-danger-icon:hover:not(:disabled) { background: #ff5252; color: white; }

/* Modal */
.modal-overlay {
  position: fixed; inset: 0; background: rgba(0,0,0,0.7);
  display: flex; align-items: center; justify-content: center; z-index: 2000;
}
.modal-content {
  background: var(--glass-bg); backdrop-filter: blur(20px);
  border: 1px solid var(--glass-border); border-radius: 16px;
  width: 90%; max-width: 500px; overflow: hidden;
}
.modal-header {
  padding: 20px; border-bottom: 1px solid var(--glass-border);
  display: flex; justify-content: space-between; align-items: center;
}
.modal-header h3 { margin: 0; font-size: 1.3rem; }
.btn-close {
  width: 32px; height: 32px; border-radius: 50%;
  background: none; border: none; color: var(--text-primary);
  cursor: pointer; font-size: 1.2rem;
}
.btn-close:hover { background: rgba(255,255,255,0.1); }
.modal-body { padding: 24px; }
.form-group { margin-bottom: 20px; }
.form-group label {
  display: block; margin-bottom: 8px; font-weight: 600; font-size: 0.9rem;
}
.form-input, .form-textarea {
  width: 100%; padding: 12px; background: var(--glass-bg);
  border: 1px solid var(--glass-border); border-radius: 8px;
  color: var(--text-primary); font-family: inherit;
}
.form-textarea { min-height: 100px; resize: vertical; }
.modal-footer {
  padding: 20px; border-top: 1px solid var(--glass-border);
  display: flex; gap: 10px; justify-content: flex-end;
}
.btn-secondary {
  padding: 10px 20px; background: var(--glass-border); border: none;
  border-radius: 8px; color: var(--text-primary); cursor: pointer;
}
.btn-secondary:hover { background: rgba(255,255,255,0.1); }
.btn-primary {
  padding: 10px 20px; background: #ff7eb3; border: none;
  border-radius: 8px; color: white; cursor: pointer; font-weight: 600;
}
.btn-primary:hover { background: #ff5a9e; }

/* Transitions */
.collapse-enter-active, .collapse-leave-active { transition: opacity 0.2s, transform 0.2s; }
.collapse-enter-from, .collapse-leave-to { opacity: 0; transform: translateY(-6px); }
.fade-enter-active, .fade-leave-active { transition: opacity 0.3s; }
.fade-enter-from, .fade-leave-to { opacity: 0; }
.slide-left-enter-active, .slide-left-leave-active {
  transition: transform 0.3s ease, opacity 0.3s;
}
.slide-left-enter-from, .slide-left-leave-to {
  transform: translateX(100%); opacity: 0;
}

/* Modern Groups Design - Compact */
.groups-list-modern {
  display: flex;
  flex-direction: column;
  gap: 12px;
  padding: 12px 16px;
}

.groups-top-actions {
  display: flex;
  align-items: center;
}

.btn-primary-modern {
  flex: 1;
  background: linear-gradient(135deg, #ff7eb3 0%, #ff5a9e 100%);
  border: none;
  color: white;
  padding: 8px 16px;
  border-radius: 8px;
  font-weight: 600;
  font-size: 0.85rem;
  cursor: pointer;
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  transition: all 0.2s ease;
  box-shadow: 0 2px 8px rgba(255, 126, 179, 0.2);
}
.btn-primary-modern:hover {
  transform: translateY(-1px);
  box-shadow: 0 4px 12px rgba(255, 126, 179, 0.3);
}
.btn-primary-modern:active {
  transform: translateY(0);
}
.btn-primary-modern i {
  font-size: 0.9rem;
}

.empty-state-modern {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  padding: 40px 20px;
  text-align: center;
}
.empty-icon {
  width: 50px;
  height: 50px;
  border-radius: 50%;
  background: linear-gradient(135deg, rgba(255, 126, 179, 0.1) 0%, rgba(122, 252, 255, 0.1) 100%);
  display: flex;
  align-items: center;
  justify-content: center;
  margin-bottom: 12px;
}
.empty-icon i {
  font-size: 1.3rem;
  color: #ff7eb3;
  opacity: 0.5;
}
.empty-state-modern h4 {
  margin: 0 0 6px 0;
  font-size: 0.95rem;
  color: var(--text-primary);
}
.empty-state-modern p {
  margin: 0;
  font-size: 0.8rem;
  color: var(--text-secondary);
  max-width: 200px;
}

.groups-grid {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.group-card-modern {
  background: var(--glass-bg);
  border: 1px solid var(--glass-border);
  border-radius: 10px;
  padding: 12px;
  cursor: pointer;
  transition: all 0.2s ease;
  position: relative;
  overflow: hidden;
  display: flex;
  align-items: center;
  gap: 12px;
}
.group-card-modern::before {
  content: '';
  position: absolute;
  left: 0;
  top: 0;
  bottom: 0;
  width: 3px;
  background: linear-gradient(180deg, #ff7eb3, #7afcff);
  opacity: 0;
  transition: opacity 0.2s;
}
.group-card-modern:hover {
  border-color: rgba(255, 126, 179, 0.4);
  transform: translateX(2px);
  background: rgba(255, 126, 179, 0.03);
}
.group-card-modern:hover::before {
  opacity: 1;
}
.group-card-modern.active {
  border-color: #ff7eb3;
  background: linear-gradient(135deg, rgba(255, 126, 179, 0.08) 0%, rgba(122, 252, 255, 0.03) 100%);
}
.group-card-modern.active::before {
  opacity: 1;
}

.group-card-header {
  display: flex;
  align-items: center;
  gap: 12px;
  flex: 1;
}

.group-icon {
  width: 36px;
  height: 36px;
  border-radius: 8px;
  background: linear-gradient(135deg, rgba(255, 126, 179, 0.15), rgba(122, 252, 255, 0.15));
  display: flex;
  align-items: center;
  justify-content: center;
  overflow: hidden;
  border: 1px solid rgba(255, 126, 179, 0.2);
  flex-shrink: 0;
}
.group-icon img {
  width: 100%;
  height: 100%;
  object-fit: cover;
}
.group-icon i {
  font-size: 1rem;
  color: #ff7eb3;
}

.group-card-badge {
  width: 20px;
  height: 20px;
  border-radius: 50%;
  background: #ff7eb3;
  display: flex;
  align-items: center;
  justify-content: center;
  color: white;
  font-size: 0.7rem;
  flex-shrink: 0;
}

.group-card-body {
  flex: 1;
  min-width: 0;
}
.group-card-body h4 {
  margin: 0 0 4px 0;
  font-size: 0.9rem;
  font-weight: 600;
  color: var(--text-primary);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.group-card-meta {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 0.75rem;
}
.group-card-meta span {
  display: flex;
  align-items: center;
  gap: 4px;
  color: var(--text-secondary);
}
.group-card-meta i {
  font-size: 0.7rem;
}
.group-status {
  background: rgba(122, 252, 255, 0.1);
  padding: 2px 6px;
  border-radius: 8px;
  color: #7afcff;
  font-size: 0.7rem;
  font-weight: 500;
}

.clickable-profile {
  cursor: pointer;
}

.rich-presence-pill {
  display: inline-block;
  margin: 2px 0;
  padding: 2px 8px;
  font-size: 0.72rem;
  font-weight: 600;
  color: #4ade80;
  background: rgba(74, 222, 128, 0.14);
  border: 1px solid rgba(74, 222, 128, 0.35);
  border-radius: 999px;
  width: fit-content;
}
</style>
