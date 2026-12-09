import React, { useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Modal,
  Platform,
  StyleSheet,
  Text,
  TextInputInstance,
  TouchableOpacity,
  View
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import * as Haptics from 'expo-haptics';
import { AuthField } from './AuthField';
import { createThemedStyles, usePrefs } from '../context/PreferencesContext';
import { fonts } from '../theme/typography';
import { apiClient, ApiError } from '../services/api';
import type { Strings } from '../i18n/strings';

/** Must match PASSWORD_MIN_LENGTH in the backend change-password service. */
export const PASSWORD_MIN_LENGTH = 8;

type Field = 'current' | 'new' | 'confirm';

interface ChangePasswordModalProps {
  visible: boolean;
  onClose: () => void;
  onSuccess: () => void;
}

function serverErrorMessage(err: unknown, s: Strings['changePassword']): { message: string; field?: Field } {
  if (!(err instanceof ApiError)) return { message: s.failed };
  if (err.status === 429) return { message: s.tooManyAttempts };
  switch (err.code) {
    case 'wrong_current_password':
      return { message: s.wrongCurrent, field: 'current' };
    case 'too_short':
      return { message: s.tooShort(PASSWORD_MIN_LENGTH), field: 'new' };
    case 'same_as_current':
      return { message: s.sameAsCurrent, field: 'new' };
    case 'no_password':
      return { message: s.noPassword };
    default:
      return { message: s.failed };
  }
}

export const ChangePasswordModal: React.FC<ChangePasswordModalProps> = ({ visible, onClose, onSuccess }) => {
  const { colors, t } = usePrefs();
  const s = t.changePassword;
  const styles = useStyles();

  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPasswords, setShowPasswords] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [invalidField, setInvalidField] = useState<Field | null>(null);
  const [saving, setSaving] = useState(false);

  const newRef = useRef<TextInputInstance>(null);
  const confirmRef = useRef<TextInputInstance>(null);

  // Never keep typed passwords around once the sheet is closed.
  useEffect(() => {
    if (visible) return;
    setCurrentPassword('');
    setNewPassword('');
    setConfirmPassword('');
    setShowPasswords(false);
    setError(null);
    setInvalidField(null);
    setSaving(false);
  }, [visible]);

  const clearError = () => {
    setError(null);
    setInvalidField(null);
  };

  const fail = (message: string, field?: Field) => {
    setError(message);
    setInvalidField(field ?? null);
    try {
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
    } catch {
      // Haptics optional
    }
  };

  const handleSubmit = async () => {
    if (saving) return;
    if (!currentPassword || !newPassword || !confirmPassword) {
      fail(s.missingFields, !currentPassword ? 'current' : !newPassword ? 'new' : 'confirm');
      return;
    }
    if (newPassword.length < PASSWORD_MIN_LENGTH) {
      fail(s.tooShort(PASSWORD_MIN_LENGTH), 'new');
      return;
    }
    if (newPassword !== confirmPassword) {
      fail(s.mismatch, 'confirm');
      return;
    }
    if (newPassword === currentPassword) {
      fail(s.sameAsCurrent, 'new');
      return;
    }

    setSaving(true);
    clearError();
    try {
      await apiClient.changePassword(currentPassword, newPassword);
      try {
        void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      } catch {
        // Haptics optional
      }
      onSuccess();
    } catch (err) {
      const { message, field } = serverErrorMessage(err, s);
      fail(message, field);
    } finally {
      setSaving(false);
    }
  };

  const visibilityToggle = (
    <TouchableOpacity
      onPress={() => setShowPasswords((prev) => !prev)}
      hitSlop={8}
      accessibilityLabel={showPasswords ? s.hidePassword : s.showPassword}
    >
      <Ionicons name={showPasswords ? 'eye-off-outline' : 'eye-outline'} size={20} color={colors.textSecondary} />
    </TouchableOpacity>
  );

  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose}>
      <KeyboardAvoidingView
        style={styles.backdrop}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      >
        <View style={styles.card}>
          <Text style={styles.title}>{s.title}</Text>

          {error ? (
            <View style={styles.errorBox} accessibilityLiveRegion="polite">
              <Ionicons name="alert-circle-outline" size={18} color={colors.red} />
              <Text style={styles.errorText}>{error}</Text>
            </View>
          ) : null}

          <AuthField
            label={s.current}
            icon="lock-closed-outline"
            invalid={invalidField === 'current'}
            value={currentPassword}
            onChangeText={(value) => {
              setCurrentPassword(value);
              clearError();
            }}
            placeholder="••••••••"
            secureTextEntry={!showPasswords}
            autoCapitalize="none"
            autoCorrect={false}
            textContentType="password"
            autoComplete="current-password"
            returnKeyType="next"
            submitBehavior="submit"
            onSubmitEditing={() => newRef.current?.focus()}
            trailing={visibilityToggle}
          />

          <AuthField
            ref={newRef}
            label={s.new}
            icon="key-outline"
            invalid={invalidField === 'new'}
            value={newPassword}
            onChangeText={(value) => {
              setNewPassword(value);
              clearError();
            }}
            placeholder="••••••••"
            secureTextEntry={!showPasswords}
            autoCapitalize="none"
            autoCorrect={false}
            textContentType="newPassword"
            autoComplete="new-password"
            returnKeyType="next"
            submitBehavior="submit"
            onSubmitEditing={() => confirmRef.current?.focus()}
            containerStyle={styles.tightField}
          />
          <Text style={styles.hint}>{s.hint(PASSWORD_MIN_LENGTH)}</Text>

          <AuthField
            ref={confirmRef}
            label={s.confirm}
            icon="key-outline"
            invalid={invalidField === 'confirm'}
            value={confirmPassword}
            onChangeText={(value) => {
              setConfirmPassword(value);
              clearError();
            }}
            placeholder="••••••••"
            secureTextEntry={!showPasswords}
            autoCapitalize="none"
            autoCorrect={false}
            textContentType="newPassword"
            autoComplete="new-password"
            returnKeyType="go"
            onSubmitEditing={handleSubmit}
          />

          <View style={styles.actions}>
            <TouchableOpacity style={styles.cancel} onPress={onClose} disabled={saving}>
              <Text style={styles.cancelText}>{t.common.cancel}</Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={[styles.submit, saving && styles.disabled]}
              onPress={handleSubmit}
              disabled={saving}
              activeOpacity={0.85}
            >
              {saving ? (
                <ActivityIndicator color={colors.onAccent} size="small" />
              ) : (
                <Text style={styles.submitText}>{s.submit}</Text>
              )}
            </TouchableOpacity>
          </View>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
};

const useStyles = createThemedStyles((colors) =>
  StyleSheet.create({
    backdrop: {
      flex: 1,
      backgroundColor: colors.overlayDark,
      justifyContent: 'center',
      padding: 22
    },
    card: {
      backgroundColor: colors.bgCard,
      borderRadius: 22,
      borderWidth: 1,
      borderColor: colors.borderPink,
      padding: 20
    },
    title: {
      color: colors.textPrimary,
      fontSize: 18,
      fontFamily: fonts.bold,
      marginBottom: 8
    },
    errorBox: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 8,
      backgroundColor: colors.redSoft,
      borderWidth: 1,
      borderColor: colors.redBorder,
      borderRadius: 12,
      padding: 12,
      marginVertical: 6
    },
    errorText: {
      flex: 1,
      color: colors.red,
      fontFamily: fonts.regular,
      fontSize: 13
    },
    tightField: {
      marginBottom: -6
    },
    hint: {
      fontSize: 12,
      fontFamily: fonts.regular,
      color: colors.textMuted,
      marginBottom: 8,
      marginLeft: 4
    },
    actions: {
      flexDirection: 'row',
      gap: 10,
      marginTop: 8
    },
    cancel: {
      flex: 1,
      paddingVertical: 12,
      borderRadius: 12,
      borderWidth: 1,
      borderColor: colors.border,
      alignItems: 'center'
    },
    cancelText: {
      color: colors.textSecondary,
      fontFamily: fonts.semiBold
    },
    submit: {
      flex: 1,
      paddingVertical: 12,
      borderRadius: 12,
      backgroundColor: colors.pink,
      alignItems: 'center',
      justifyContent: 'center'
    },
    disabled: {
      opacity: 0.5
    },
    submitText: {
      color: colors.onAccent,
      fontFamily: fonts.bold
    }
  })
);
