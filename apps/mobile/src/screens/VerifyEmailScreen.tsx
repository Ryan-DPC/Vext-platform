import React, { useEffect, useState } from 'react';
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { colors } from '../theme/colors';
import { useAuth } from '../context/AuthContext';
import { SixDigitCodeInput } from '../components/SixDigitCodeInput';

interface VerifyEmailScreenProps {
  email: string;
  onBackToLogin: () => void;
}

export const VerifyEmailScreen: React.FC<VerifyEmailScreenProps> = ({
  email,
  onBackToLogin
}) => {
  const insets = useSafeAreaInsets();
  const { verifyEmail, resendVerificationCode } = useAuth();

  const [code, setCode] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [successMsg, setSuccessMsg] = useState('');
  const [cooldown, setCooldown] = useState(60);

  useEffect(() => {
    const id = setInterval(() => {
      setCooldown((prev) => (prev > 0 ? prev - 1 : 0));
    }, 1000);
    return () => clearInterval(id);
  }, []);

  const handleVerify = async (submittedCode?: string) => {
    const target = (submittedCode ?? code).replace(/\D/g, '');
    if (target.length !== 6) {
      setError('Veuillez saisir les 6 chiffres du code.');
      return;
    }

    setError('');
    setSuccessMsg('');
    setLoading(true);
    try {
      await verifyEmail(email, target);
    } catch (err: any) {
      setError(err?.message || 'Code invalide ou expiré.');
    } finally {
      setLoading(false);
    }
  };

  const handleResend = async () => {
    if (cooldown > 0 || loading) return;
    setError('');
    setSuccessMsg('');
    setLoading(true);
    try {
      const msg = await resendVerificationCode(email);
      setSuccessMsg(msg || 'Nouveau code envoyé.');
      setCooldown(60);
      setCode('');
    } catch (err: any) {
      setError(err?.message || 'Impossible de renvoyer le code.');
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
          { paddingTop: Math.max(insets.top + 24, 44), paddingBottom: insets.bottom + 24 }
        ]}
        keyboardShouldPersistTaps="handled"
      >
        <TouchableOpacity style={styles.backBtn} onPress={onBackToLogin}>
          <Ionicons name="arrow-back" size={20} color={colors.textPrimary} />
          <Text style={styles.backText}>Retour à la connexion</Text>
        </TouchableOpacity>

        <View style={styles.card}>
          <View style={styles.iconCircle}>
            <Ionicons name="mail-open-outline" size={30} color={colors.pink} />
          </View>
          <Text style={styles.title}>Vérification e-mail</Text>
          <Text style={styles.subtitle}>
            Entrez le code à 6 chiffres envoyé à{'\n'}
            <Text style={styles.email}>{email}</Text>
          </Text>

          {error ? (
            <View style={styles.errorBox}>
              <Ionicons name="alert-circle" size={16} color={colors.red} />
              <Text style={styles.errorText}>{error}</Text>
            </View>
          ) : null}

          {successMsg ? (
            <View style={styles.successBox}>
              <Ionicons name="checkmark-circle" size={16} color={colors.green} />
              <Text style={styles.successText}>{successMsg}</Text>
            </View>
          ) : null}

          <View style={styles.codeWrap}>
            <SixDigitCodeInput
              value={code}
              onChange={(val) => {
                setCode(val);
                setError('');
              }}
              onComplete={(val) => {
                void handleVerify(val);
              }}
              disabled={loading}
              accent="pink"
            />
          </View>

          <TouchableOpacity
            style={[styles.btnPrimary, (loading || code.length !== 6) && styles.btnDisabled]}
            onPress={() => handleVerify()}
            disabled={loading || code.length !== 6}
          >
            {loading ? (
              <ActivityIndicator color="#ffffff" />
            ) : (
              <Text style={styles.btnPrimaryText}>VALIDER LE CODE</Text>
            )}
          </TouchableOpacity>

          <TouchableOpacity
            style={styles.resendBtn}
            onPress={handleResend}
            disabled={cooldown > 0 || loading}
          >
            <Text style={[styles.resendText, cooldown > 0 && styles.resendDisabled]}>
              {cooldown > 0 ? `Renvoyer un code (${cooldown}s)` : 'Renvoyer un nouveau code'}
            </Text>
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
    marginBottom: 24
  },
  backText: {
    color: colors.textSecondary,
    fontSize: 14,
    fontWeight: '600'
  },
  card: {
    backgroundColor: colors.bgCard,
    borderRadius: 24,
    borderWidth: 1,
    borderColor: colors.border,
    padding: 22,
    alignItems: 'center'
  },
  iconCircle: {
    width: 64,
    height: 64,
    borderRadius: 32,
    backgroundColor: 'rgba(255, 126, 179, 0.12)',
    borderWidth: 1,
    borderColor: colors.borderPink,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 14
  },
  title: {
    fontSize: 22,
    fontWeight: '800',
    color: colors.textPrimary
  },
  subtitle: {
    color: colors.textSecondary,
    fontSize: 13,
    textAlign: 'center',
    lineHeight: 20,
    marginTop: 8,
    marginBottom: 18
  },
  email: {
    color: colors.pink,
    fontWeight: '700'
  },
  errorBox: {
    width: '100%',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: 'rgba(255, 71, 87, 0.14)',
    borderRadius: 12,
    padding: 10,
    marginBottom: 14
  },
  errorText: {
    flex: 1,
    color: colors.red,
    fontSize: 13
  },
  successBox: {
    width: '100%',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: 'rgba(46, 204, 113, 0.14)',
    borderRadius: 12,
    padding: 10,
    marginBottom: 14
  },
  successText: {
    flex: 1,
    color: colors.green,
    fontSize: 13
  },
  codeWrap: {
    marginVertical: 14
  },
  btnPrimary: {
    width: '100%',
    marginTop: 10,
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
    letterSpacing: 0.8
  },
  btnDisabled: {
    opacity: 0.5
  },
  resendBtn: {
    marginTop: 18,
    paddingVertical: 6
  },
  resendText: {
    color: colors.cyan,
    fontWeight: '700',
    fontSize: 13
  },
  resendDisabled: {
    color: colors.textMuted
  }
});
