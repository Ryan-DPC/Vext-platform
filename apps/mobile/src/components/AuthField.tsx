import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Pressable,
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
      // Lit as soon as a finger touches the field. On iOS a username/password field can take
      // up to ~3 s to focus while AutoFill loads, and without feedback the tap looks lost.
      const [touched, setTouched] = useState(false);
      const touchTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
      const styles = useStyles();
      const { colors } = usePrefs();
      const inputRef = useRef<TextInputInstance | null>(null);

      // Keeps a local handle for tap-to-focus while still exposing the input to the parent.
      const setInputRef = useCallback(
        (node: TextInputInstance | null) => {
          inputRef.current = node;
          if (typeof ref === 'function') ref(node);
          else if (ref) ref.current = node;
        },
        [ref]
      );

      // The whole 50pt box looks tappable, so any tap in it (icon, padding) focuses the input.
      const focusInput = useCallback(() => inputRef.current?.focus(), []);

      const clearTouched = useCallback(() => {
        if (touchTimerRef.current) clearTimeout(touchTimerRef.current);
        touchTimerRef.current = null;
        setTouched(false);
      }, []);

      // Clears itself if no focus follows (the touch was a scroll), so the field never stays lit.
      const markTouched = useCallback(() => {
        setTouched(true);
        if (touchTimerRef.current) clearTimeout(touchTimerRef.current);
        touchTimerRef.current = setTimeout(() => {
          touchTimerRef.current = null;
          setTouched(false);
        }, 5000);
      }, []);

      useEffect(
        () => () => {
          if (touchTimerRef.current) clearTimeout(touchTimerRef.current);
        },
        []
      );

      const handleFocus = useCallback(
        (e: FocusEvent) => {
          clearTouched();
          setFocused(true);
          onFocus?.(e);
        },
        [onFocus, clearTouched]
      );

      const handleBlur = useCallback(
        (e: FocusEvent) => {
          clearTouched();
          setFocused(false);
          onBlur?.(e);
        },
        [onBlur, clearTouched]
      );

      const active = focused || touched;

      return (
        <View style={containerStyle}>
          {label ? <Text style={styles.label}>{label}</Text> : null}
          <Pressable
            onPressIn={markTouched}
            onPress={focusInput}
            accessible={false}
            style={[
              styles.inputWrap,
              active && styles.inputWrapFocused,
              invalid && styles.inputWrapInvalid
            ]}
          >
            {prefix ??
              (icon ? (
                <Ionicons
                  name={icon}
                  size={18}
                  color={invalid ? colors.red : active ? colors.pink : colors.textSecondary}
                />
              ) : null)}
            <TextInput
              ref={setInputRef}
              placeholderTextColor={colors.textMuted}
              style={styles.input}
              onFocus={handleFocus}
              onBlur={handleBlur}
              onPressIn={markTouched}
              {...inputProps}
            />
            {trailing}
          </Pressable>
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
    // Fill the box height so taps above or below the text line still hit the input.
    alignSelf: 'stretch',
    color: colors.textPrimary,
    fontFamily: fonts.regular,
    fontSize: 15
  }
})
);
