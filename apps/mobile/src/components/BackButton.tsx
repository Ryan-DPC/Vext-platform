import React from 'react';
import { StyleSheet, TouchableOpacity } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { createThemedStyles, usePrefs } from '../context/PreferencesContext';

interface BackButtonProps {
  onPress: () => void;
  accessibilityLabel?: string;
}

export const BackButton: React.FC<BackButtonProps> = ({ onPress, accessibilityLabel }) => {
  const styles = useStyles();
  const { colors, t } = usePrefs();
  return (
    <TouchableOpacity
      style={styles.btn}
      onPress={onPress}
      hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? t.common.back}
    >
      <Ionicons name="chevron-back" size={28} color={colors.textPrimary} />
    </TouchableOpacity>
  );
};

const useStyles = createThemedStyles(() =>
  StyleSheet.create({
  btn: {
    width: 36,
    height: 40,
    alignItems: 'center',
    justifyContent: 'center'
  }
})
);
