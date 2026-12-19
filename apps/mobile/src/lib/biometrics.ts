import AsyncStorage from "@react-native-async-storage/async-storage";
import * as LocalAuthentication from "expo-local-authentication";

const BIOMETRIC_KEY = "orbit.mobile.biometric_lock";

export interface BiometricCapability {
  available: boolean;
  label: string;
}

export async function getBiometricCapability(): Promise<BiometricCapability> {
  try {
    const [hasHardware, enrolled, types] = await Promise.all([
      LocalAuthentication.hasHardwareAsync(),
      LocalAuthentication.isEnrolledAsync(),
      LocalAuthentication.supportedAuthenticationTypesAsync(),
    ]);
    const available = hasHardware && enrolled;
    let label = "Biometrics";
    if (types.includes(LocalAuthentication.AuthenticationType.FACIAL_RECOGNITION)) {
      label = "Face ID";
    } else if (types.includes(LocalAuthentication.AuthenticationType.FINGERPRINT)) {
      label = "Touch ID";
    }
    return { available, label };
  } catch {
    return { available: false, label: "Biometrics" };
  }
}

export async function getBiometricLockEnabled(): Promise<boolean> {
  try {
    return (await AsyncStorage.getItem(BIOMETRIC_KEY)) === "true";
  } catch {
    return false;
  }
}

export async function setBiometricLockEnabled(enabled: boolean): Promise<boolean> {
  if (enabled) {
    const cap = await getBiometricCapability();
    if (!cap.available) return false;
    const auth = await promptBiometricUnlock(`Enable ${cap.label} for Orbit`);
    if (!auth) return false;
  }
  await AsyncStorage.setItem(BIOMETRIC_KEY, enabled ? "true" : "false").catch(() => {});
  return enabled;
}

export async function promptBiometricUnlock(promptMessage = "Unlock Orbit"): Promise<boolean> {
  try {
    const res = await LocalAuthentication.authenticateAsync({
      promptMessage,
      cancelLabel: "Cancel",
      fallbackLabel: "Use Passcode",
      disableDeviceFallback: false,
    });
    return res.success;
  } catch {
    return false;
  }
}
