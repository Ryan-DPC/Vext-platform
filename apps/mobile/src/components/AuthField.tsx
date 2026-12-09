import React, { useCallback, useState } from 'react';
import {
  StyleSheet,
  Text,
  TextInput,
  TextInputInstance,
  TextInputProps,
  View,
  ViewStyle
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { createThemedStyles, usePrefs } from '../context/PreferencesContext';
import { fonts } from '../theme/typography';

interface AuthFieldProps extends TextInputProps {
  label?: string;
  icon?: keyof typeof Ionicons.glyphMap;
  /** Rendered before the input instead of an icon (e.g. "#"). */
  prefix?: React.ReactNode;
  /** Rendered after the input (e.g. show/hide password toggle). */
  trailing?: React.ReactNode;
  invalid?: boolean;
  containerStyle?: ViewStyle;
}

type FocusEvent = Parameters<NonNullable<TextInputProps['onFocus']>>[0];

/**
 * Memoized so that typing in one field does not re-render its siblings: with stable
 * props from the parent, only the field whose value changed is reconciled.
 */
export const AuthField = React.memo(
  React.forwardRef<TextInputInstance, AuthFieldProps>(
    ({ label, icon, prefix, trailing, invalid, containerStyle, onFocus, onBlur, ...inputProps }, ref) => {
      const [focused, setFocused] = useState(false);
      const styles = useStyles();
      const { colors } = usePrefs();

      const handleFocus = useCallback(
        (e: FocusEvent) => {
          setFocused(true);
          onFocus?.(e);
        },
        [onFocus]
      );

      const handleBlur = useCallback(
        (e: FocusEvent) => {
          setFocused(false);
          onBlur?.(e);
        },
        [onBlur]
      );

      return (
        <View style={containerStyle}>
          {label ? <Text style={styles.label}>{label}</Text> : null}
          <View
            style={[
              styles.inputWrap,
              focused && styles.inputWrapFocused,
              invalid && styles.inputWrapInvalid
            ]}
          >
            {prefix ??
              (icon ? (
                <Ionicons
                  name={icon}
                  size={18}
                  color={invalid ? colors.red : focused ? colors.pink : colors.textSecondary}
                />
              ) : null)}
            <TextInput
              ref={ref}
              placeholderTextColor={colors.textMuted}
              style={styles.input}
              onFocus={handleFocus}
              onBlur={handleBlur}
              {...inputProps}
            />
            {trailing}
          </View>
        </View>
      );
    }
  )
);

AuthField.displayName = 'AuthField';

const useStyles = createThemedStyles((colors) =>
  StyleSheet.create({
  label: {
    fontSize: 12,
    fontFamily: fonts.semiBold,
    color: colors.textSecondary,
    marginBottom: 6,
    marginTop: 6
  },
  inputWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    backgroundColor: colors.bgInput,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: 14,
    paddingHorizontal: 14,
    height: 50,
    marginBottom: 10
  },
  inputWrapFocused: {
    borderColor: colors.pink,
    backgroundColor: colors.accentSoft
  },
  inputWrapInvalid: {
    borderColor: colors.red,
    backgroundColor: colors.redSoft
  },
  input: {
    flex: 1,
    color: colors.textPrimary,
    fontFamily: fonts.regular,
    fontSize: 15
  }
})
);
