import { SettingsPanel } from "@/components/settings-panel";
import { AiProvidersSettings } from "@/features/ai-providers/components/ai-providers-settings";
import { BankSyncSettings } from "@/features/bank-sync/components/bank-sync-settings";
import { DeviceTokenSettings } from "@/features/device-tokens/components/device-token-settings";
import { MobilePairingSettings } from "@/features/mobile-pairing/components/mobile-pairing-settings";
import { SharedAccountSettings } from "@/features/shared-account/components/shared-account-settings";

export function IntegrationsSettings() {
  return (
    <SettingsPanel>
      <SharedAccountSettings />
      <BankSyncSettings />
      <MobilePairingSettings />
      <DeviceTokenSettings />
      <AiProvidersSettings />
    </SettingsPanel>
  );
}
