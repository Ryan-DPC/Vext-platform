import React from 'react';
import { Image, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { createThemedStyles } from '../context/PreferencesContext';
import { fonts } from '../theme/typography';

export const AppHeader: React.FC = () => {
  const insets = useSafeAreaInsets();
  const styles = useStyles();

  return (
    <View style={[styles.header, { paddingTop: Math.max(insets.top + 6, 16) }]}>
      <Image source={require('../../assets/logo.png')} style={styles.logo} />
      <Text style={styles.title}>VEXT</Text>
    </View>
  );
};

const useStyles = createThemedStyles((colors) =>
  StyleSheet.create({
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 18,
    paddingBottom: 12,
    backgroundColor: colors.bgPrimary
  },
  logo: {
    width: 28,
    height: 28,
    borderRadius: 8
  },
  title: {
    fontSize: 20,
    fontFamily: fonts.bold,
    letterSpacing: 0.2,
    color: colors.textPrimary
  }
})
);
