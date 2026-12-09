import { config } from '../../config';

export type FeatureFlag = 'SMS_VERIFICATION' | 'N8N';

export const featureFlags = {
  isEnabled(flag: FeatureFlag): boolean {
    if (flag === 'SMS_VERIFICATION') return config.FEATURE_SMS_VERIFICATION;
    return config.FEATURE_N8N && Boolean(config.N8N_WEBHOOK_URL && config.N8N_WEBHOOK_SECRET);
  },
  capabilities() {
    return { smsVerification: this.isEnabled('SMS_VERIFICATION'), n8n: this.isEnabled('N8N') };
  },
};
