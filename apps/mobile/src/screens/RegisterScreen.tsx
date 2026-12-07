import React, { useState } from 'react';
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { colors } from '../theme/colors';
import { useAuth } from '../context/AuthContext';

interface RegisterScreenProps {
  onBackToLogin: () => void;
  onRegistered: (email: string) => void;
}

export const RegisterScreen: React.FC<RegisterScreenProps> = ({
  onBackToLogin,
  onRegistered
}) => {
  const insets = useSafeAreaInsets();
  const { register } = useAuth();

  const [username, setUsername] = useState('');
  const [tag, setTag] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  const handleRegister = async () => {
    const cleanUser = username.trim();
    const cleanTag = tag.trim();
    const cleanEmail = email.trim().toLowerCase();

    if (cleanUser.length < 2 || cleanUser.length > 32) {
      setError('Le pseudo doit contenir entre 2 et 32 caractères.');
      return;
    }
    if (!/^[a-zA-Z0-9]{3,4}$/.test(cleanTag)) {
      setError('Le tag doit comporter 3 ou 4 caractères alphanumériques (ex: 1234).');
      return;
    }
    if (!cleanEmail.includes('@')) {
      setError('Veuillez saisir une adresse e-mail valide.');
      return;
    }
    if (password.length < 6) {
      setError('Le mot de passe doit contenir au moins 6 caractères.');
      return;
    }

    setError('');
    setLoading(true);
    try {
      const res = await register({
        username: cleanUser,
        tag: cleanTag,
        email: cleanEmail,
        password
      });
      onRegistered(res.email || cleanEmail);
    } catch (err: any) {
      setError(err?.message || 'Erreur lors de la création du compte.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <KeyboardAvoidingView
      style={styles.flex}
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
    >
      <ScrollView
        contentContainerStyle={[
          styles.container,
          { paddingTop: Math.max(insets.top + 20, 40), paddingBottom: insets.bottom + 24 }
        ]}
        keyboardShouldPersistTaps="handled"
      >
        <TouchableOpacity style={styles.backBtn} onPress={onBackToLogin}>
          <Ionicons name="arrow-back" size={20} color={colors.textPrimary} />
          <Text style={styles.backText}>Connexion</Text>
        </TouchableOpacity>

        <Text style={styles.title}>Créer un compte</Text>
        <Text style={styles.subtitle}>Rejoignez la plateforme sociale VEXT.</Text>

        <View style={styles.card}>
          {error ? (
            <View style={styles.errorBox}>
              <Ionicons name="alert-circle" size={18} color={colors.red} />
              <Text style={styles.errorText}>{error}</Text>
            </View>
          ) : null}

          <Text style={styles.label}>Pseudo & Tag</Text>
          <View style={styles.rowInputs}>
            <View style={[styles.inputWrap, styles.flex2]}>
              <Ionicons name="person-outline" size={17} color={colors.textSecondary} />
              <TextInput
                value={username}
                onChangeText={setUsername}
                placeholder="Pseudo"
                placeholderTextColor={colors.textMuted}
                autoCapitalize="none"
                style={styles.input}
              />
            </View>
            <View style={[styles.inputWrap, styles.tagWrap]}>
              <Text style={styles.hash}>#</Text>
              <TextInput
                value={tag}
                onChangeText={(t) => setTag(t.replace(/[^a-zA-Z0-9]/g, '').slice(0, 4))}
                placeholder="0001"
                placeholderTextColor={colors.textMuted}
                maxLength={4}
                autoCapitalize="none"
                style={styles.input}
              />
            </View>
          </View>

          <Text style={styles.label}>Adresse e-mail</Text>
          <View style={styles.inputWrap}>
            <Ionicons name="mail-outline" size={17} color={colors.textSecondary} />
            <TextInput
              value={email}
              onChangeText={setEmail}
              placeholder="joueur@vext.io"
              placeholderTextColor={colors.textMuted}
              keyboardType="email-address"
              autoCapitalize="none"
              autoCorrect={false}
              style={styles.input}
            />
          </View>

          <Text style={styles.label}>Mot de passe</Text>
          <View style={styles.inputWrap}>
            <Ionicons name="lock-closed-outline" size={17} color={colors.textSecondary} />
            <TextInput
              value={password}
              onChangeText={setPassword}
              placeholder="Minimum 6 caractères"
              placeholderTextColor={colors.textMuted}
              secureTextEntry={!showPassword}
              autoCapitalize="none"
              style={styles.input}
            />
            <TouchableOpacity onPress={() => setShowPassword((prev) => !prev)} hitSlop={8}>
              <Ionicons
                name={showPassword ? 'eye-off-outline' : 'eye-outline'}
                size={20}
                color={colors.textSecondary}
              />
            </TouchableOpacity>
          </View>

          <TouchableOpacity
            style={[styles.btnPrimary, loading && styles.btnDisabled]}
            onPress={handleRegister}
            disabled={loading}
            activeOpacity={0.85}
          >
            {loading ? (
              <ActivityIndicator color="#ffffff" />
            ) : (
              <Text style={styles.btnPrimaryText}>CRÉER MON COMPTE</Text>
            )}
          </TouchableOpacity>
        </View>
      </ScrollView>
    </KeyboardAvoidingView>
  );
};

const styles = StyleSheet.create({
  flex: {
    flex: 1,
    backgroundColor: colors.bgPrimary
  },
  container: {
    flexGrow: 1,
    paddingHorizontal: 22
  },
  backBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    alignSelf: 'flex-start',
    marginBottom: 20
  },
  backText: {
    color: colors.textSecondary,
    fontSize: 14,
    fontWeight: '600'
  },
  title: {
    fontSize: 26,
    fontWeight: '900',
    color: colors.textPrimary
  },
  subtitle: {
    color: colors.textSecondary,
    fontSize: 13,
    marginTop: 4,
    marginBottom: 22
  },
  card: {
    backgroundColor: colors.bgCard,
    borderRadius: 24,
    borderWidth: 1,
    borderColor: colors.border,
    padding: 20
  },
  errorBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: 'rgba(255, 71, 87, 0.14)',
    borderWidth: 1,
    borderColor: 'rgba(255, 71, 87, 0.3)',
    borderRadius: 12,
    padding: 12,
    marginBottom: 14
  },
  errorText: {
    flex: 1,
    color: colors.red,
    fontSize: 13
  },
  label: {
    fontSize: 12,
    fontWeight: '700',
    color: colors.textSecondary,
    marginBottom: 6,
    marginTop: 6
  },
  rowInputs: {
    flexDirection: 'row',
    gap: 10
  },
  flex2: {
    flex: 1
  },
  tagWrap: {
    width: 106
  },
  hash: {
    color: colors.pink,
    fontWeight: '800',
    fontSize: 16
  },
  inputWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: colors.bgInput,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: 14,
    paddingHorizontal: 14,
    height: 50,
    marginBottom: 10
  },
  input: {
    flex: 1,
    color: colors.textPrimary,
    fontSize: 15
  },
  btnPrimary: {
    marginTop: 12,
    backgroundColor: colors.pink,
    borderRadius: 14,
    height: 50,
    alignItems: 'center',
    justifyContent: 'center'
  },
  btnPrimaryText: {
    color: '#ffffff',
    fontWeight: '800',
    fontSize: 15,
    letterSpacing: 1
  },
  btnDisabled: {
    opacity: 0.65
  }
});
