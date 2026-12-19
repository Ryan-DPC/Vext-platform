<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue';
import { useRouter } from 'vue-router';
import { useI18n } from 'vue-i18n';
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
                    <span v-if="invite?.group" class="group-invite-name">{{ invite.group.name }}</span>
                </div>
            </div>

            <p v-if="loading && !invite" class="group-invite-status">{{ t('social.groupInvite.loading') }}</p>

            <div v-else-if="invite?.canRespond" class="group-invite-actions">
                <button
                    type="button"
                    class="group-invite-btn accept"
                    :disabled="acting !== null"
                    @click="accept"
                >
                    {{ acting === 'accept' ? t('social.groupInvite.accepting') : t('social.groupInvite.accept') }}
                </button>
                <button
                    type="button"
                    class="group-invite-btn decline"
                    :disabled="acting !== null"
                    @click="decline"
                >
                    {{ acting === 'decline' ? t('social.groupInvite.declining') : t('social.groupInvite.decline') }}
                </button>
            </div>

            <template v-else-if="invite">
                <p v-if="statusLabel" :class="['group-invite-status', invite.status]">{{ statusLabel }}</p>
                <button
                    v-if="invite.status === 'accepted' && !invite.isInviter"
                    type="button"
                    class="group-invite-btn accept"
                    @click="openGroup"
                >
                    {{ t('social.groupInvite.openGroup') }}
                </button>
            </template>

            <p v-else class="group-invite-status">{{ t('social.groupInvite.loadError') }}</p>
        </div>
    </div>
    <span v-else>{{ content }}</span>
</template>

<style scoped>
.group-invite-message {
    display: flex;
    flex-direction: column;
    gap: 8px;
    min-width: 220px;
}

.group-invite-card {
    display: flex;
    flex-direction: column;
    gap: 10px;
    padding: 10px 12px;
    border-radius: 10px;
    background: rgba(15, 23, 42, 0.55);
    border: 1px solid rgba(122, 252, 255, 0.28);
}

.group-invite-message.compact .group-invite-card {
    padding: 8px 10px;
    gap: 8px;
}

.group-invite-header {
    display: flex;
    align-items: center;
    gap: 8px;
}

.group-invite-heading {
    display: flex;
    flex-direction: column;
    min-width: 0;
}

.group-invite-title {
    font-size: 0.72rem;
    font-weight: 600;
    text-transform: uppercase;
    letter-spacing: 0.04em;
    color: #94a3b8;
}

.group-invite-name {
    font-size: 0.9rem;
    font-weight: 700;
    color: #e2e8f0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
}

.group-invite-icon {
    width: 28px;
    height: 28px;
    border-radius: 7px;
    background: rgba(122, 252, 255, 0.16);
    color: #7afcff;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    flex-shrink: 0;
    font-size: 0.8rem;
}

.group-invite-actions {
    display: flex;
    gap: 8px;
}

.group-invite-btn {
    flex: 1;
    padding: 7px 12px;
    border-radius: 7px;
    font-size: 0.8rem;
    font-weight: 700;
    cursor: pointer;
    transition: filter 0.15s ease, transform 0.15s ease;
}

.group-invite-btn:disabled {
    opacity: 0.6;
    cursor: default;
}

.group-invite-btn:not(:disabled):hover {
    filter: brightness(1.08);
    transform: translateY(-1px);
}

.group-invite-btn.accept {
    border: none;
    background: linear-gradient(135deg, #4a9eff, #7afcff);
    color: #0b1120;
}

.group-invite-btn.decline {
    border: 1px solid rgba(248, 113, 113, 0.5);
    background: transparent;
    color: #fca5a5;
}

.group-invite-status {
    margin: 0;
    font-size: 0.78rem;
    color: #94a3b8;
}

.group-invite-status.accepted {
    color: #4ade80;
}

.group-invite-status.declined,
.group-invite-status.expired,
.group-invite-status.deleted {
    color: #fca5a5;
}
</style>
