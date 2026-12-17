<script setup lang="ts">
import { computed } from 'vue';
import { useRouter } from 'vue-router';
import { useI18n } from 'vue-i18n';
import { parseGroupInviteLink } from '../utils/groupInvite';

const props = defineProps<{
    content: string;
    compact?: boolean;
}>();

const router = useRouter();
const { t } = useI18n();

const parsed = computed(() => parseGroupInviteLink(props.content));

function openInvite() {
    if (!parsed.value) return;
    void router.push(`/groups/invite/${parsed.value.token}`);
}
</script>

<template>
    <div v-if="parsed" :class="['group-invite-message', { compact }]">
        <p v-if="parsed.prefixText" class="group-invite-prefix">{{ parsed.prefixText }}</p>
        <div class="group-invite-card">
            <div class="group-invite-header">
                <span class="group-invite-icon" aria-hidden="true">
                    <i class="fas fa-users"></i>
                </span>
                <span class="group-invite-title">{{ t('social.invite.cardTitle') }}</span>
            </div>
            <button type="button" class="group-invite-open-btn" @click="openInvite">
                <span>{{ t('social.invite.openLink') }}</span>
                <i class="fas fa-arrow-right" aria-hidden="true"></i>
            </button>
        </div>
    </div>
    <span v-else>{{ content }}</span>
</template>

<style scoped>
.group-invite-message {
    display: flex;
    flex-direction: column;
    gap: 8px;
}

.group-invite-prefix {
    margin: 0;
    line-height: 1.4;
    word-break: break-word;
}

.group-invite-card {
    display: flex;
    flex-direction: column;
    gap: 8px;
    padding: 10px 12px;
    border-radius: 10px;
    background: rgba(15, 23, 42, 0.55);
    border: 1px solid rgba(122, 252, 255, 0.28);
}

.group-invite-message.compact .group-invite-card {
    padding: 8px 10px;
    gap: 6px;
}

.group-invite-header {
    display: flex;
    align-items: center;
    gap: 8px;
    font-size: 0.82rem;
    font-weight: 600;
    color: #e2e8f0;
}

.group-invite-icon {
    width: 24px;
    height: 24px;
    border-radius: 6px;
    background: rgba(122, 252, 255, 0.16);
    color: #7afcff;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    flex-shrink: 0;
    font-size: 0.75rem;
}

.group-invite-open-btn {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 6px;
    padding: 7px 12px;
    border: none;
    border-radius: 7px;
    background: linear-gradient(135deg, #4a9eff, #7afcff);
    color: #0b1120;
    font-size: 0.8rem;
    font-weight: 700;
    cursor: pointer;
    transition: transform 0.15s ease, filter 0.15s ease;
}

.group-invite-open-btn:hover {
    filter: brightness(1.06);
    transform: translateY(-1px);
}
</style>
