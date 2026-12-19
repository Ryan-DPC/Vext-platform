<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue';
import { useRouter } from 'vue-router';
import { useI18n } from 'vue-i18n';
import { displayName } from '@/utils/username';
import { useGroupStore } from '../stores/groupStore';
import { useToastStore } from '../stores/toastStore';
import {
    acceptGroupInvite,
    declineGroupInvite,
    fetchGroupInviteCached,
    rememberGroupInvite,
    parseGroupInviteLink,
    type GroupInviteDetails
} from '../utils/groupInvite';

const props = defineProps<{
    content: string;
    compact?: boolean;
}>();

const router = useRouter();
const { t } = useI18n();
const groupStore = useGroupStore();
const toastStore = useToastStore();

const parsed = computed(() => parseGroupInviteLink(props.content));
const invite = ref<GroupInviteDetails | null>(null);
const loading = ref(false);
const acting = ref<'accept' | 'decline' | null>(null);

const inviterLabel = computed(() =>
    invite.value?.inviter?.username && !invite.value.isInviter
        ? t('social.groupInvite.invitedBy', { username: displayName(invite.value.inviter.username) })
        : ''
);

const statusLabel = computed(() => {
    switch (invite.value?.status) {
        case 'accepted':
            return t('social.groupInvite.acceptedTitle');
        case 'declined':
            return t('social.groupInvite.declinedTitle');
        case 'expired':
            return t('social.groupInvite.expiredTitle');
        case 'deleted':
            return t('social.groupInvite.deletedTitle');
        default:
            return invite.value?.isInviter ? t('social.groupInvite.inviterNote') : '';
    }
});

async function loadInvite(): Promise<void> {
    const token = parsed.value?.token;
    if (!token) return;
    loading.value = true;
    try {
        invite.value = await fetchGroupInviteCached(token);
    } catch {
        invite.value = null;
    } finally {
        loading.value = false;
    }
}

async function accept(): Promise<void> {
    const token = parsed.value?.token;
    if (!token || !invite.value?.canRespond || acting.value) return;
    acting.value = 'accept';
    try {
        const result = await acceptGroupInvite(token);
        invite.value = rememberGroupInvite({ ...invite.value, status: 'accepted', canRespond: false });
        groupStore.handleMemberJoined({ groupId: result.group.id, group: result.group });
        toastStore.success(t('social.groupInvite.acceptedDesc', { name: result.group.name }));
    } catch (error: any) {
        toastStore.error(error?.response?.data?.message || t('social.groupInvite.actionError'));
        await loadInvite();
    } finally {
        acting.value = null;
    }
}

async function decline(): Promise<void> {
    const token = parsed.value?.token;
    if (!token || !invite.value?.canRespond || acting.value) return;
    acting.value = 'decline';
    try {
        await declineGroupInvite(token);
        invite.value = rememberGroupInvite({ ...invite.value, status: 'declined', canRespond: false });
        toastStore.info(t('social.groupInvite.declinedDesc', { name: invite.value.group?.name || '' }));
    } catch (error: any) {
        toastStore.error(error?.response?.data?.message || t('social.groupInvite.actionError'));
        await loadInvite();
    } finally {
        acting.value = null;
    }
}

async function openGroup(): Promise<void> {
    const groupId = invite.value?.group?.id;
    if (groupId) await groupStore.selectGroup(groupId);
    await router.push({ path: '/social', query: { tab: 'groups' } });
}

onMounted(() => {
    void loadInvite();
});

watch(() => parsed.value?.token, () => {
    void loadInvite();
});
</script>

<template>
    <div v-if="parsed" :class="['group-invite-message', { compact }]">
        <div class="group-invite-card">
            <div class="group-invite-header">
                <span class="group-invite-icon" aria-hidden="true">
                    <i class="fas fa-users"></i>
                </span>
                <div class="group-invite-heading">
                    <span class="group-invite-title">{{ t('social.groupInvite.cardTitle') }}</span>
                    <span class="group-invite-name">{{ invite?.group?.name || '…' }}</span>
                    <span v-if="invite?.group || inviterLabel" class="group-invite-meta">
                        <template v-if="inviterLabel">{{ inviterLabel }}</template>
                        <template v-if="inviterLabel && invite?.group"> · </template>
                        <template v-if="invite?.group">
                            {{ t('social.groupInvite.memberCount', invite.group.memberCount) }}
                        </template>
                    </span>
                </div>
            </div>

            <p v-if="loading && !invite" class="group-invite-status">{{ t('social.groupInvite.loading') }}</p>

            <div v-else-if="invite?.canRespond" class="group-invite-actions">
                <button
                    type="button"
                    class="group-invite-btn decline"
                    :disabled="acting !== null"
                    @click="decline"
                >
                    {{ acting === 'decline' ? t('social.groupInvite.declining') : t('social.groupInvite.decline') }}
                </button>
                <button
                    type="button"
                    class="group-invite-btn accept"
                    :disabled="acting !== null"
                    @click="accept"
                >
                    {{ acting === 'accept' ? t('social.groupInvite.accepting') : t('social.groupInvite.accept') }}
                </button>
            </div>

            <div v-else-if="invite" class="group-invite-footer">
                <p v-if="statusLabel" :class="['group-invite-status', invite.status]">
                    <i v-if="invite.status === 'accepted'" class="fas fa-check" aria-hidden="true"></i>
                    <i v-else-if="invite.status !== 'pending'" class="fas fa-times" aria-hidden="true"></i>
                    {{ statusLabel }}
                </p>
                <button
                    v-if="invite.status === 'accepted' && !invite.isInviter"
                    type="button"
                    class="group-invite-btn ghost"
                    @click="openGroup"
                >
                    {{ t('social.groupInvite.openGroup') }}
                </button>
            </div>

            <p v-else class="group-invite-status">{{ t('social.groupInvite.loadError') }}</p>
        </div>
    </div>
    <span v-else>{{ content }}</span>
</template>

<style scoped>
.group-invite-message {
    --invite-accent: #5b7fb8;
    --invite-accent-strong: #4a6a9f;
    --invite-border: rgba(120, 150, 200, 0.22);
    --invite-surface: rgba(22, 28, 40, 0.92);
    width: min(100%, 620px);
}

.group-invite-message.compact {
    width: min(100%, 360px);
}

.group-invite-card {
    display: flex;
    flex-direction: row;
    align-items: center;
    justify-content: space-between;
    flex-wrap: wrap;
    gap: 14px 20px;
    padding: 14px 18px;
    border-radius: 14px;
    background: var(--invite-surface);
    border: 1px solid var(--invite-border);
    box-shadow: 0 8px 24px rgba(0, 0, 0, 0.25);
}

.group-invite-message.compact .group-invite-card {
    flex-direction: column;
    align-items: stretch;
    gap: 12px;
    padding: 12px 14px;
}

.group-invite-header {
    display: flex;
    align-items: center;
    gap: 12px;
    flex: 1 1 220px;
    min-width: 0;
}

.group-invite-icon {
    width: 40px;
    height: 40px;
    border-radius: 10px;
    background: rgba(91, 127, 184, 0.16);
    color: #9db4d8;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    flex-shrink: 0;
    font-size: 1rem;
}

.group-invite-heading {
    display: flex;
    flex-direction: column;
    gap: 2px;
    min-width: 0;
}

.group-invite-title {
    font-size: 0.68rem;
    font-weight: 600;
    text-transform: uppercase;
    letter-spacing: 0.06em;
    color: #8291a8;
}

.group-invite-name {
    font-size: 1rem;
    font-weight: 700;
    color: #e8edf5;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
}

.group-invite-meta {
    font-size: 0.78rem;
    color: #8f9bb0;
}

.group-invite-actions {
    display: flex;
    gap: 10px;
    flex-shrink: 0;
}

.group-invite-actions .group-invite-btn {
    min-width: 112px;
}

.group-invite-message.compact .group-invite-actions .group-invite-btn {
    flex: 1;
    min-width: 0;
}

.group-invite-footer {
    display: flex;
    align-items: center;
    justify-content: flex-end;
    gap: 14px;
    flex-shrink: 0;
}

.group-invite-message.compact .group-invite-footer {
    justify-content: space-between;
}

.group-invite-btn {
    padding: 9px 14px;
    border-radius: 9px;
    font-size: 0.84rem;
    font-weight: 600;
    cursor: pointer;
    transition: background-color 0.15s ease, border-color 0.15s ease, color 0.15s ease;
}

.group-invite-btn:disabled {
    opacity: 0.55;
    cursor: default;
}

.group-invite-btn.accept {
    border: 1px solid var(--invite-accent);
    background: var(--invite-accent-strong);
    color: #f1f5fb;
}

.group-invite-btn.accept:not(:disabled):hover {
    background: var(--invite-accent);
}

.group-invite-btn.decline,
.group-invite-btn.ghost {
    border: 1px solid rgba(255, 255, 255, 0.12);
    background: rgba(255, 255, 255, 0.04);
    color: #c3ccd9;
}

.group-invite-btn.decline:not(:disabled):hover,
.group-invite-btn.ghost:not(:disabled):hover {
    border-color: rgba(255, 255, 255, 0.22);
    background: rgba(255, 255, 255, 0.08);
}

.group-invite-status {
    display: flex;
    align-items: center;
    gap: 6px;
    margin: 0;
    font-size: 0.8rem;
    color: #8f9bb0;
}

.group-invite-status.accepted {
    color: #7fbf9a;
}

.group-invite-status.declined,
.group-invite-status.expired,
.group-invite-status.deleted {
    color: #c99595;
}
</style>
