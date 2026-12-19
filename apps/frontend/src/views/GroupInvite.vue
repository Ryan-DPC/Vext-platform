<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { useI18n } from 'vue-i18n';
import { avatarSrc, onAvatarError } from '@/utils/avatar';
import { splitUsername } from '@/utils/username';
import { useGroupStore } from '../stores/groupStore';
import { useToastStore } from '../stores/toastStore';
import {
    acceptGroupInvite,
    declineGroupInvite,
    fetchGroupInvite,
    type GroupInviteDetails
} from '../utils/groupInvite';

const route = useRoute();
const router = useRouter();
const { t } = useI18n();
const groupStore = useGroupStore();
const toastStore = useToastStore();

const token = computed(() => String(route.params.token || '').trim());
const loading = ref(true);
const acting = ref<'accept' | 'decline' | null>(null);
const invite = ref<GroupInviteDetails | null>(null);
const errorMessage = ref('');
const actionError = ref('');

const inviterName = computed(() =>
    invite.value?.inviter?.username ? splitUsername(invite.value.inviter.username).name : ''
);

const groupTitle = computed(() => invite.value?.group?.name || t('social.groupInvite.deletedTitle'));

async function loadInvite() {
    if (!token.value) {
        invite.value = null;
        errorMessage.value = t('social.groupInvite.loadError');
        loading.value = false;
        return;
    }

    loading.value = true;
    errorMessage.value = '';
    actionError.value = '';
    try {
        invite.value = await fetchGroupInvite(token.value);
    } catch (error: any) {
        invite.value = null;
        errorMessage.value = error?.response?.data?.message || t('social.groupInvite.loadError');
    } finally {
        loading.value = false;
    }
}

async function handleAccept() {
    if (!invite.value?.canRespond || acting.value) return;
    acting.value = 'accept';
    actionError.value = '';
    try {
        const result = await acceptGroupInvite(token.value);
        groupStore.handleMemberJoined({ groupId: result.group.id, group: result.group });
        await groupStore.selectGroup(result.group.id);
        toastStore.success(t('social.groupInvite.acceptedDesc', { name: result.group.name }));
        await router.push({ path: '/social', query: { tab: 'groups' } });
    } catch (error: any) {
        const msg = error?.response?.data?.message || t('social.groupInvite.actionError');
        actionError.value = msg;
        toastStore.error(msg);
    } finally {
        acting.value = null;
    }
}

async function handleDecline() {
    if (!invite.value?.canRespond || acting.value) return;
    acting.value = 'decline';
    actionError.value = '';
    try {
        await declineGroupInvite(token.value);
        const name = invite.value.group?.name || '';
        invite.value = {
            ...invite.value,
            status: 'declined',
            canRespond: false
        };
        toastStore.info(t('social.groupInvite.declinedDesc', { name }));
    } catch (error: any) {
        const msg = error?.response?.data?.message || t('social.groupInvite.actionError');
        actionError.value = msg;
        toastStore.error(msg);
    } finally {
        acting.value = null;
    }
}

async function openGroup() {
    if (invite.value?.group?.id) {
        await groupStore.selectGroup(invite.value.group.id);
    }
    await router.push({ path: '/social', query: { tab: 'groups' } });
}

function goToSocial() {
    void router.push({ path: '/social', query: { tab: 'groups' } });
}

onMounted(() => {
    void loadInvite();
});

watch(token, () => {
    void loadInvite();
});
</script>

<template>
    <div class="group-invite-page">
        <div class="invite-panel">
            <div class="invite-badge">
                <i class="fas fa-users" aria-hidden="true"></i>
                <span>{{ t('social.groupInvite.pageTitle') }}</span>
            </div>

            <div v-if="loading" class="invite-state">
                <i class="fas fa-spinner fa-spin state-icon" aria-hidden="true"></i>
                <p>{{ t('social.groupInvite.loading') }}</p>
            </div>

            <div v-else-if="errorMessage || !invite" class="invite-state">
                <i class="fas fa-exclamation-circle state-icon error" aria-hidden="true"></i>
                <p class="error-text">{{ errorMessage || t('social.groupInvite.loadError') }}</p>
                <button type="button" class="btn-secondary" @click="goToSocial">
                    {{ t('social.groupInvite.backToSocial') }}
                </button>
            </div>

            <div v-else class="invite-details">
                <div class="group-emblem">
                    <img
                        v-if="invite.group?.icon_url"
                        :src="invite.group.icon_url"
                        :alt="groupTitle"
                        class="group-emblem-img"
                    />
                    <span v-else class="group-emblem-fallback">
                        {{ (invite.group?.name || 'G').charAt(0).toUpperCase() }}
                    </span>
                </div>

                <h1 class="group-name">{{ groupTitle }}</h1>

                <p v-if="invite.group?.description" class="group-description">
                    {{ invite.group.description }}
                </p>

                <div class="invite-meta">
                    <div class="inviter-chip">
                        <img
                            :src="avatarSrc(invite.inviter.profile_pic)"
                            :alt="inviterName"
                            class="inviter-avatar"
                            @error="onAvatarError($event)"
                        />
                        <span>{{ t('social.groupInvite.invitedBy', { username: inviterName }) }}</span>
                    </div>
                    <div v-if="invite.group" class="member-count">
                        <i class="fas fa-user-friends" aria-hidden="true"></i>
                        <span>{{ t('social.groupInvite.memberCount', { count: invite.group.memberCount }) }}</span>
                    </div>
                </div>

                <p v-if="actionError" class="inline-error">{{ actionError }}</p>

                <div v-if="invite.canRespond" class="invite-actions">
                    <button
                        type="button"
                        class="btn-accept"
                        :disabled="acting !== null"
                        @click="handleAccept"
                    >
                        <i class="fas fa-check" aria-hidden="true"></i>
                        <span>{{ acting === 'accept' ? t('social.groupInvite.accepting') : t('social.groupInvite.accept') }}</span>
                    </button>
                    <button
                        type="button"
                        class="btn-decline"
                        :disabled="acting !== null"
                        @click="handleDecline"
                    >
                        <i class="fas fa-times" aria-hidden="true"></i>
                        <span>{{ acting === 'decline' ? t('social.groupInvite.declining') : t('social.groupInvite.decline') }}</span>
                    </button>
                </div>

                <div v-else class="invite-status-box">
                    <template v-if="invite.status === 'accepted'">
                        <h3>{{ t('social.groupInvite.acceptedTitle') }}</h3>
                        <p>{{ t('social.groupInvite.acceptedDesc', { name: groupTitle }) }}</p>
                        <div class="invite-actions">
                            <button v-if="invite.group" type="button" class="btn-accept" @click="openGroup">
                                {{ t('social.groupInvite.openGroup') }}
                            </button>
                            <button type="button" class="btn-secondary" @click="goToSocial">
                                {{ t('social.groupInvite.backToSocial') }}
                            </button>
                        </div>
                    </template>

                    <template v-else-if="invite.status === 'declined'">
                        <h3>{{ t('social.groupInvite.declinedTitle') }}</h3>
                        <p>{{ t('social.groupInvite.declinedDesc', { name: groupTitle }) }}</p>
                        <button type="button" class="btn-secondary" @click="goToSocial">
                            {{ t('social.groupInvite.backToSocial') }}
                        </button>
                    </template>

                    <template v-else-if="invite.status === 'expired'">
                        <h3>{{ t('social.groupInvite.expiredTitle') }}</h3>
                        <p>{{ t('social.groupInvite.expiredDesc') }}</p>
                        <button type="button" class="btn-secondary" @click="goToSocial">
                            {{ t('social.groupInvite.backToSocial') }}
                        </button>
                    </template>

                    <template v-else-if="invite.status === 'deleted'">
                        <h3>{{ t('social.groupInvite.deletedTitle') }}</h3>
                        <p>{{ t('social.groupInvite.deletedDesc') }}</p>
                        <button type="button" class="btn-secondary" @click="goToSocial">
                            {{ t('social.groupInvite.backToSocial') }}
                        </button>
                    </template>

                    <template v-else>
                        <p>{{ t('social.groupInvite.inviterNote') }}</p>
                        <button type="button" class="btn-secondary" @click="goToSocial">
                            {{ t('social.groupInvite.backToSocial') }}
                        </button>
                    </template>
                </div>
            </div>
        </div>
    </div>
</template>

<style scoped>
.group-invite-page {
    min-height: calc(100vh - 80px);
    display: flex;
    align-items: center;
    justify-content: center;
    padding: 32px 20px;
}

.invite-panel {
    width: 100%;
    max-width: 460px;
    background: rgba(18, 22, 34, 0.94);
    border: 1px solid rgba(122, 252, 255, 0.22);
    border-radius: 18px;
    padding: 28px 26px;
    box-shadow: 0 20px 50px rgba(0, 0, 0, 0.45);
    display: flex;
    flex-direction: column;
    align-items: center;
    text-align: center;
    gap: 18px;
}

.invite-badge {
    display: inline-flex;
    align-items: center;
    gap: 8px;
    padding: 6px 14px;
    border-radius: 999px;
    background: rgba(122, 252, 255, 0.12);
    border: 1px solid rgba(122, 252, 255, 0.26);
    color: #7afcff;
    font-size: 0.82rem;
    font-weight: 700;
    letter-spacing: 0.03em;
    text-transform: uppercase;
}

.invite-state {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 14px;
    padding: 16px 0;
    color: #cbd5e1;
}

.state-icon {
    font-size: 2rem;
    color: #7afcff;
}

.state-icon.error,
.error-text,
.inline-error {
    color: #ff6b81;
}

.inline-error {
    margin: 0;
    font-size: 0.88rem;
}

.invite-details {
    width: 100%;
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 14px;
}

.group-emblem {
    width: 72px;
    height: 72px;
    border-radius: 18px;
    overflow: hidden;
    background: linear-gradient(135deg, rgba(74, 158, 255, 0.28), rgba(122, 252, 255, 0.22));
    border: 1px solid rgba(122, 252, 255, 0.35);
    display: flex;
    align-items: center;
    justify-content: center;
}

.group-emblem-img {
    width: 100%;
    height: 100%;
    object-fit: cover;
}

.group-emblem-fallback {
    font-size: 2rem;
    font-weight: 800;
    color: #7afcff;
}

.group-name {
    margin: 0;
    font-size: 1.65rem;
    font-weight: 800;
    color: #f8fafc;
    word-break: break-word;
}

.group-description {
    margin: 0;
    font-size: 0.92rem;
    color: #94a3b8;
    line-height: 1.45;
}

.invite-meta {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: center;
    gap: 10px 16px;
    padding: 10px 14px;
    border-radius: 12px;
    background: rgba(255, 255, 255, 0.04);
    border: 1px solid rgba(255, 255, 255, 0.08);
    font-size: 0.88rem;
    color: #cbd5e1;
}

.inviter-chip,
.member-count {
    display: inline-flex;
    align-items: center;
    gap: 8px;
}

.inviter-avatar {
    width: 24px;
    height: 24px;
    border-radius: 50%;
    object-fit: cover;
}

.invite-actions {
    width: 100%;
    display: flex;
    gap: 12px;
    margin-top: 8px;
}

.invite-actions button {
    flex: 1;
}

.btn-accept,
.btn-decline,
.btn-secondary {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 8px;
    padding: 11px 18px;
    border-radius: 10px;
    font-size: 0.95rem;
    font-weight: 700;
    cursor: pointer;
    border: none;
    transition: transform 0.15s ease, filter 0.15s ease, opacity 0.15s ease;
}

.btn-accept {
    background: linear-gradient(135deg, #22c55e, #16a34a);
    color: #ffffff;
}

.btn-decline {
    background: rgba(239, 68, 68, 0.16);
    border: 1px solid rgba(239, 68, 68, 0.45);
    color: #fca5a5;
}

.btn-secondary {
    background: rgba(255, 255, 255, 0.08);
    border: 1px solid rgba(255, 255, 255, 0.15);
    color: #e2e8f0;
}

.btn-accept:hover:not(:disabled),
.btn-decline:hover:not(:disabled),
.btn-secondary:hover:not(:disabled) {
    filter: brightness(1.08);
    transform: translateY(-1px);
}

.btn-accept:disabled,
.btn-decline:disabled {
    opacity: 0.55;
    cursor: not-allowed;
}

.invite-status-box {
    width: 100%;
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 10px;
    padding-top: 6px;
}

.invite-status-box h3 {
    margin: 0;
    font-size: 1.05rem;
    color: #f8fafc;
}

.invite-status-box p {
    margin: 0;
    font-size: 0.9rem;
    color: #94a3b8;
}
</style>
