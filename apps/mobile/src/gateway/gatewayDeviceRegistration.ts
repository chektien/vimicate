import * as Device from 'expo-device';
import { gatewayDeviceFamilyForProfile } from './gatewayDeviceFamily';
import type { GatewayProfile } from './setupCode';

/** Read at each handshake: whether this is physical hardware, and the family its signed registration uses. */
export function gatewayDeviceRegistration(profile: GatewayProfile) {
  const physicalFamily = Device.deviceType === Device.DeviceType.PHONE ? 'iphone' as const : 'ipad' as const;
  return { physicalDevice: Device.isDevice !== false, deviceFamily: gatewayDeviceFamilyForProfile(profile, physicalFamily) };
}
