import React, { useRef, useState } from 'react';
import {
  StyleSheet,
  Text,
  TextInput,
  TextInputInstance,
  TextInputKeyPressEvent,
  View
} from 'react-native';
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

export const SixDigitCodeInput: React.FC<SixDigitCodeInputProps> = ({
  value,
  onChange,
  onComplete,
  disabled = false,
  accent = 'cyan',
  invalid = false
}) => {
  const inputRefs = useRef<(TextInputInstance | null)[]>([]);
  const [focusedIndex, setFocusedIndex] = useState<number | null>(null);
  const styles = useStyles();
  const { colors, t } = usePrefs();

  const cleanValue = normalizeSixDigits(value);
  const digits = Array.from({ length: 6 }, (_, i) => cleanValue[i] ?? '');

  const commitDigits = (nextArray: string[]) => {
    const joined = nextArray.join('').slice(0, 6);
    onChange(joined);
    if (joined.length === 6) {
      onComplete?.(joined);
    }
  };

  const handleChangeText = (index: number, raw: string) => {
    if (disabled) return;
    const cleaned = raw.replace(/\D/g, '');

    // Handle full paste (e.g. "482 - 915" or "482915")
    if (cleaned.length > 1) {
      const sliced = cleaned.slice(0, 6);
      const next = Array.from({ length: 6 }, (_, i) => sliced[i] ?? '');
      const focusTarget = Math.min(sliced.length, 5);
      inputRefs.current[focusTarget]?.focus();
      commitDigits(next);
      return;
    }

    const next = [...digits];
    if (cleaned.length === 1) {
      next[index] = cleaned;
      commitDigits(next);
      if (index < 5) {
        inputRefs.current[index + 1]?.focus();
      }
    } else {
      next[index] = '';
      commitDigits(next);
    }
  };

  const handleKeyPress = (index: number, e: TextInputKeyPressEvent) => {
    if (disabled) return;
    if (e.nativeEvent.key === 'Backspace' && !digits[index] && index > 0) {
      const next = [...digits];
      next[index - 1] = '';
      commitDigits(next);
      inputRefs.current[index - 1]?.focus();
    }
  };

  const renderBox = (idx: number) => {
    const isFocused = focusedIndex === idx;
    const isFilled = digits[idx] !== '';
    const activeBorder = accent === 'pink' ? colors.pink : colors.cyan;

    return (
      <TextInput
        key={idx}
        ref={(el) => {
          inputRefs.current[idx] = el;
        }}
        value={digits[idx]}
        onChangeText={(text) => handleChangeText(idx, text)}
        onKeyPress={(e) => handleKeyPress(idx, e)}
        onFocus={() => setFocusedIndex(idx)}
        onBlur={() => setFocusedIndex((prev) => (prev === idx ? null : prev))}
        editable={!disabled}
        keyboardType="number-pad"
        maxLength={6}
        textContentType="oneTimeCode"
        autoComplete="one-time-code"
        selectTextOnFocus
        accessibilityLabel={t.verify.digit(idx + 1)}
        style={[
          styles.box,
          isFilled && { borderColor: colors.borderPink, color: colors.pink },
          isFocused && { borderColor: activeBorder, backgroundColor: colors.accentSoft },
          invalid && { borderColor: colors.red, backgroundColor: colors.redSoft, color: colors.red },
          disabled && styles.boxDisabled
        ]}
      />
    );
  };

  return (
    <View style={styles.container}>
      <View style={styles.group}>{[0, 1, 2].map(renderBox)}</View>
      <Text style={styles.separator}>—</Text>
      <View style={styles.group}>{[3, 4, 5].map(renderBox)}</View>
    </View>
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
    color: colors.textPrimary,
    fontSize: 22,
    fontFamily: fonts.bold,
    textAlign: 'center'
  },
  boxDisabled: {
    opacity: 0.55
  },
  separator: {
    color: colors.cyan,
    fontSize: 20,
    fontFamily: fonts.bold,
    marginHorizontal: 2
  }
})
);
