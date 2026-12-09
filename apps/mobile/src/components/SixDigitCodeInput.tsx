import React, { useRef, useState } from 'react';
import { Pressable, StyleSheet, Text, TextInput, TextInputInstance, View } from 'react-native';
import { createThemedStyles, usePrefs } from '../context/PreferencesContext';
import { fonts } from '../theme/typography';
import { normalizeSixDigits } from '../utils/qrAuth';

interface SixDigitCodeInputProps {
  value: string;
  onChange: (digits: string) => void;
  onComplete?: (digits: string) => void;
  disabled?: boolean;
  accent?: 'pink' | 'cyan';
  invalid?: boolean;
}

/**
 * Six boxes backed by one hidden text field, so fast typing, paste and iOS code autofill all
 * land in order (per-box fields lose keystrokes while focus moves between them).
 */
export const SixDigitCodeInput: React.FC<SixDigitCodeInputProps> = ({
  value,
  onChange,
  onComplete,
  disabled = false,
  accent = 'cyan',
  invalid = false
}) => {
  const inputRef = useRef<TextInputInstance | null>(null);
  const [focused, setFocused] = useState(false);
  const styles = useStyles();
  const { colors, t } = usePrefs();

  const cleanValue = normalizeSixDigits(value).slice(0, 6);
  const activeIndex = Math.min(cleanValue.length, 5);

  const handleChangeText = (raw: string) => {
    if (disabled) return;
    const next = raw.replace(/\D/g, '').slice(0, 6);
    onChange(next);
    if (next.length === 6 && next !== cleanValue) {
      onComplete?.(next);
    }
  };

  const renderBox = (idx: number) => {
    const digit = cleanValue[idx] ?? '';
    const isActive = focused && idx === activeIndex;
    const activeBorder = accent === 'pink' ? colors.pink : colors.cyan;

    return (
      <View
        key={idx}
        style={[
          styles.box,
          digit !== '' && { borderColor: colors.borderPink },
          isActive && { borderColor: activeBorder, backgroundColor: colors.accentSoft },
          invalid && { borderColor: colors.red, backgroundColor: colors.redSoft },
          disabled && styles.boxDisabled
        ]}
      >
        <Text style={[styles.digit, { color: invalid ? colors.red : colors.pink }]}>{digit}</Text>
      </View>
    );
  };

  return (
    <Pressable
      onPress={() => inputRef.current?.focus()}
      disabled={disabled}
      accessibilityRole="none"
      style={styles.container}
    >
      <View style={styles.group}>{[0, 1, 2].map(renderBox)}</View>
      <Text style={styles.separator}>—</Text>
      <View style={styles.group}>{[3, 4, 5].map(renderBox)}</View>

      <TextInput
        ref={(el) => {
          inputRef.current = el;
        }}
        value={cleanValue}
        onChangeText={handleChangeText}
        onFocus={() => setFocused(true)}
        onBlur={() => setFocused(false)}
        editable={!disabled}
        keyboardType="number-pad"
        maxLength={6}
        textContentType="oneTimeCode"
        autoComplete="one-time-code"
        caretHidden
        accessibilityLabel={t.verify.digit(activeIndex + 1)}
        style={styles.hiddenInput}
      />
    </Pressable>
  );
};

const useStyles = createThemedStyles((colors) =>
  StyleSheet.create({
  container: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8
  },
  group: {
    flexDirection: 'row',
    gap: 6
  },
  box: {
    width: 44,
    height: 54,
    borderRadius: 12,
    borderWidth: 1.5,
    borderColor: colors.border,
    backgroundColor: colors.bgPrimary,
    alignItems: 'center',
    justifyContent: 'center'
  },
  digit: {
    fontSize: 22,
    fontFamily: fonts.bold
  },
  boxDisabled: {
    opacity: 0.55
  },
  separator: {
    color: colors.cyan,
    fontSize: 20,
    fontFamily: fonts.bold,
    marginHorizontal: 2
  },
  // Covers the boxes so taps focus it, but draws nothing.
  hiddenInput: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    opacity: 0.011,
    color: 'transparent'
  }
})
);
