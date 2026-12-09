import React, { useEffect, useState } from 'react';
import { Alert, ScrollView, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import * as Haptics from 'expo-haptics';
import Constants from 'expo-constants';
import { createThemedStyles, usePrefs } from '../context/PreferencesContext';
import { fonts } from '../theme/typography';
import { useAuth } from '../context/AuthContext';
import { Avatar } from '../components/Avatar';
import { apiClient } from '../services/api';
import { registerForPushNotifications } from '../services/notifications';
import { ChangePasswordModal } from '../components/ChangePasswordModal';

type IconName = keyof typeof Ionicons.glyphMap;

interface RowProps {
  icon: IconName;
  iconColor: string;
  iconBg: string;
  label: string;
  value?: string;
  valueColor?: string;
  trailing?: React.ReactNode;
  last?: boolean;
  /** Makes the row tappable and shows a chevron. */
  onPress?: () => void;
}

const SettingsRow: React.FC<RowProps> = ({
  icon,
  iconColor,
  iconBg,
  label,
  value,
  valueColor,
  trailing,
  last,
  onPress
}) => {
  const styles = useStyles();
  const { colors } = usePrefs();
  const content = (
    <>
      <View style={[styles.rowIcon, { backgroundColor: iconBg }]}>
        <Ionicons name={icon} size={16} color={iconColor} />
      </View>
      <View style={[styles.rowBody, !last && styles.rowDivider]}>
        <Text style={styles.rowLabel}>{label}</Text>
        {value ? (
          <Text style={[styles.rowValue, valueColor ? { color: valueColor } : null]} numberOfLines={1}>
            {value}
          </Text>
        ) : null}
        {trailing}
        {onPress ? <Ionicons name="chevron-forward" size={18} color={colors.textMuted} /> : null}
      </View>
    </>
  );

  if (!onPress) return <View style={styles.row}>{content}</View>;
  return (
    <TouchableOpacity style={styles.row} onPress={onPress} activeOpacity={0.6} accessibilityRole="button">
      {content}
    </TouchableOpacity>
  );
};

const SettingsGroup: React.FC<{ title?: string; children: React.ReactNode }> = ({
  title,
  children
}) => {
  const styles = useStyles();
  return (
    <View>
      {title ? <Text style={styles.groupTitle}>{title}</Text> : null}
      <View style={styles.group}>{children}</View>
    </View>
  );
};

interface SegmentOption<T extends string> {
  value: T;
  label: string;
}

function SegmentedPicker<T extends string>({
  options,
  value,
  onChange,
  accessibilityLabel
}: {
  options: SegmentOption<T>[];
  value: T;
  onChange: (value: T) => void;
  accessibilityLabel: string;
}) {
  const styles = useStyles();
  return (
    <View style={styles.segment} accessibilityRole="radiogroup" accessibilityLabel={accessibilityLabel}>
      {options.map((opt) => {
        const active = opt.value === value;
        return (
          <TouchableOpacity
            key={opt.value}
            style={[styles.segmentBtn, active && styles.segmentBtnActive]}
            onPress={() => {
              if (active) return;
              try {
                void Haptics.selectionAsync();
              } catch {
                // Haptics optional
              }
              onChange(opt.value);
            }}
            activeOpacity={0.7}
            accessibilityRole="radio"
            accessibilityState={{ selected: active }}
          >
            <Text style={[styles.segmentText, active && styles.segmentTextActive]}>{opt.label}</Text>
          </TouchableOpacity>
        );
      })}
    </View>
  );
}

export const SettingsScreen: React.FC = () => {
  const { user, serverUrl, logout, refreshProfile } = useAuth();
  const { colors, t, theme, setTheme, language, setLanguage } = usePrefs();
  const styles = useStyles();

  // Server-side switch (notification_preferences.push_notifications, on by default).
  const serverPushEnabled = user?.notification_preferences?.push_notifications !== false;
  const [pushEnabled, setPushEnabled] = useState(serverPushEnabled);
  const [savingPush, setSavingPush] = useState(false);
  const [showChangePassword, setShowChangePassword] = useState(false);
  useEffect(() => setPushEnabled(serverPushEnabled), [serverPushEnabled]);

  const togglePush = async (next: boolean) => {
    if (!user || savingPush) return;
    setPushEnabled(next);
    setSavingPush(true);
    try {
      // The server replaces the whole object: keep the other preferences as they are.
      const current = user.notification_preferences || {};
      await apiClient.updateNotificationPreferences({
        email_updates: current.email_updates ?? true,
        marketing_emails: current.marketing_emails ?? false,
        push_notifications: next
      });
      if (next) void registerForPushNotifications(language);
      await refreshProfile().catch(() => {});
    } catch {
      setPushEnabled(!next);
      Alert.alert(t.settings.notifications, t.settings.notificationsError);
    } finally {
      setSavingPush(false);
    }
  };

  if (!user) return null;

  const chfBalance = Number(user.balances?.chf ?? 0).toFixed(2);
  const vtxTokens = Number(user.tokens ?? 0);
  const appVersion = Constants.expoConfig?.version ?? '—';

  return (
    <ScrollView
      style={styles.root}
      contentContainerStyle={styles.content}
      showsVerticalScrollIndicator={false}
    >
      {/* Account card */}
      <View style={styles.accountCard}>
        <View style={styles.accountTop}>
          <Avatar
            uri={user.profile_pic || user.profile_picture}
            username={user.username}
            size={60}
            status="online"
            serverUrl={serverUrl}
          />
          <View style={styles.accountText}>
            <Text style={styles.username} numberOfLines={1}>
              {user.username}
            </Text>
            <Text style={styles.email} numberOfLines={1}>
              {user.email || t.settings.verifiedAccount}
            </Text>
          </View>
        </View>

        <View style={styles.statsRow}>
          <View style={styles.statCol}>
            <Text style={styles.statVal}>{user.elo ?? 1600}</Text>
            <Text style={styles.statLabel}>ELO</Text>
          </View>
          <View style={styles.statDivider} />
          <View style={styles.statCol}>
            <Text style={styles.statVal}>{t.settings.level(user.level ?? 1)}</Text>
            <Text style={styles.statLabel}>{user.xp ?? 0} XP</Text>
          </View>
          <View style={styles.statDivider} />
          <View style={styles.statCol}>
            <Text style={styles.statVal}>{user.games_owned ?? 0}</Text>
            <Text style={styles.statLabel}>{t.settings.games}</Text>
          </View>
        </View>
      </View>

      <SettingsGroup title={t.settings.wallet}>
        <SettingsRow
          icon="cash-outline"
          iconColor={colors.green}
          iconBg={colors.greenSoft}
          label={t.settings.balance}
          value={`${chfBalance} CHF`}
          valueColor={colors.textPrimary}
        />
        <SettingsRow
          icon="diamond-outline"
          iconColor={colors.cyan}
          iconBg={colors.accentSecondarySoft}
          label={t.settings.tokens}
          value={`${vtxTokens} VTX`}
          valueColor={colors.cyan}
          last
        />
      </SettingsGroup>

      <SettingsGroup title={t.settings.security}>
        <SettingsRow
          icon="lock-closed-outline"
          iconColor={colors.pink}
          iconBg={colors.accentSoft}
          label={t.settings.changePassword}
          onPress={() => setShowChangePassword(true)}
          last
        />
      </SettingsGroup>

      <SettingsGroup title={t.settings.app}>
        <SettingsRow
          icon={theme === 'dark' ? 'moon-outline' : 'sunny-outline'}
          iconColor={colors.pink}
          iconBg={colors.accentSoft}
          label={t.settings.theme}
          trailing={
            <SegmentedPicker
              accessibilityLabel={t.settings.theme}
              value={theme}
              onChange={setTheme}
              options={[
                { value: 'dark', label: t.settings.dark },
                { value: 'light', label: t.settings.light }
              ]}
            />
          }
        />
        <SettingsRow
          icon="language-outline"
          iconColor={colors.cyan}
          iconBg={colors.accentSecondarySoft}
          label={t.settings.language}
          trailing={
            <SegmentedPicker
              accessibilityLabel={t.settings.language}
              value={language}
              onChange={setLanguage}
              options={[
                { value: 'fr', label: 'FR' },
                { value: 'en', label: 'EN' }
              ]}
            />
          }
        />
        <SettingsRow
          icon={pushEnabled ? 'notifications-outline' : 'notifications-off-outline'}
          iconColor={colors.amber}
          iconBg={colors.bgSurface}
          label={t.settings.notifications}
          trailing={
            <SegmentedPicker
              accessibilityLabel={t.settings.notifications}
              value={pushEnabled ? 'on' : 'off'}
              onChange={(v) => void togglePush(v === 'on')}
              options={[
                { value: 'on', label: t.settings.on },
                { value: 'off', label: t.settings.off }
              ]}
            />
          }
        />
        <SettingsRow
          icon="information-circle-outline"
          iconColor={colors.textSecondary}
          iconBg={colors.bgSurface}
          label={t.settings.version}
          value={appVersion}
          last
        />
      </SettingsGroup>

      <View style={styles.group}>
        <TouchableOpacity style={styles.logoutRow} onPress={logout} activeOpacity={0.6}>
          <Text style={styles.logoutText}>{t.settings.logout}</Text>
        </TouchableOpacity>
      </View>

      <ChangePasswordModal
        visible={showChangePassword}
        onClose={() => setShowChangePassword(false)}
        onSuccess={() => {
          setShowChangePassword(false);
          Alert.alert(t.changePassword.title, t.changePassword.success);
        }}
      />
    </ScrollView>
  );
};

const useStyles = createThemedStyles((colors) =>
  StyleSheet.create({
    root: {
      flex: 1,
      backgroundColor: colors.bgPrimary
    },
    content: {
      paddingHorizontal: 18,
      paddingTop: 4,
      paddingBottom: 36,
      gap: 24
    },
    accountCard: {
      backgroundColor: colors.bgCard,
      borderRadius: 18,
      borderWidth: 1,
      borderColor: colors.border,
      overflow: 'hidden'
    },
    accountTop: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 14,
      padding: 16
    },
    accountText: {
      flex: 1
    },
    username: {
      fontSize: 19,
      fontFamily: fonts.bold,
      color: colors.textPrimary
    },
    email: {
      marginTop: 2,
      fontSize: 13,
      fontFamily: fonts.regular,
      color: colors.textSecondary
    },
    statsRow: {
      flexDirection: 'row',
      alignItems: 'center',
      borderTopWidth: 1,
      borderTopColor: colors.border,
      paddingVertical: 12
    },
    statCol: {
      flex: 1,
      alignItems: 'center',
      gap: 2
    },
    statDivider: {
      width: 1,
      height: 24,
      backgroundColor: colors.border
    },
    statVal: {
      fontSize: 15,
      fontFamily: fonts.semiBold,
      color: colors.textPrimary
    },
    statLabel: {
      fontSize: 11,
      fontFamily: fonts.medium,
      color: colors.textMuted
    },
    groupTitle: {
      fontSize: 13,
      fontFamily: fonts.medium,
      color: colors.textMuted,
      marginBottom: 6,
      marginLeft: 16
    },
    group: {
      backgroundColor: colors.bgCard,
      borderRadius: 14,
      borderWidth: 1,
      borderColor: colors.border,
      overflow: 'hidden'
    },
    row: {
      flexDirection: 'row',
      alignItems: 'center',
      paddingLeft: 14
    },
    rowIcon: {
      width: 28,
      height: 28,
      borderRadius: 7,
      alignItems: 'center',
      justifyContent: 'center',
      marginRight: 12
    },
    rowBody: {
      flex: 1,
      flexDirection: 'row',
      alignItems: 'center',
      gap: 8,
      minHeight: 50,
      paddingRight: 14
    },
    rowDivider: {
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: colors.borderStrong
    },
    rowLabel: {
      flex: 1,
      fontSize: 15,
      fontFamily: fonts.regular,
      color: colors.textPrimary
    },
    rowValue: {
      flexShrink: 1,
      fontSize: 15,
      fontFamily: fonts.regular,
      color: colors.textSecondary,
      textAlign: 'right'
    },
    segment: {
      flexDirection: 'row',
      backgroundColor: colors.bgSurface,
      borderRadius: 9,
      padding: 2
    },
    segmentBtn: {
      minWidth: 52,
      paddingHorizontal: 10,
      paddingVertical: 5,
      borderRadius: 7,
      alignItems: 'center'
    },
    segmentBtnActive: {
      backgroundColor: colors.bgCard,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: colors.borderStrong
    },
    segmentText: {
      fontSize: 13,
      fontFamily: fonts.medium,
      color: colors.textSecondary
    },
    segmentTextActive: {
      color: colors.textPrimary,
      fontFamily: fonts.semiBold
    },
    logoutRow: {
      minHeight: 50,
      alignItems: 'center',
      justifyContent: 'center'
    },
    logoutText: {
      fontSize: 15,
      fontFamily: fonts.medium,
      color: colors.red
    }
  })
);
