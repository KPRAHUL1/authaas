/** Well-known FIDO2 AAGUIDs mapped to user-friendly authenticator names. */
const KNOWN_AAGUIDS: Record<string, string> = {
  'fbfc3007-154e-4ecc-8c0b-6e020557d7bd': 'iCloud Keychain',
  'dd4ec289-e01d-41c9-bb89-70fa845d4bf2': 'Apple Passwords (Managed)',
  'ea9b8d66-4d01-1d21-3ce4-b6b48cb575d4': 'Google Password Manager',
  'bada5566-a7aa-401f-bd96-45619a55120d': '1Password',
  'd548826e-79b4-db40-a3d8-11116f7e8349': 'Bitwarden',
  '08987058-cadc-4b81-b6e1-30de50dcbe96': 'Windows Hello',
  '9ddd1817-af5a-4672-a2b9-3e3dd95000a9': 'Windows Hello',
  '6028b017-b1d4-4c02-b4b3-afcdafc96bb2': 'Windows Hello',
};

export function passkeyLabel(aaguid: string | undefined, deviceType: string): string {
  const known = aaguid ? KNOWN_AAGUIDS[aaguid.toLowerCase()] : undefined;
  if (known) return known;
  return deviceType === 'multiDevice' ? 'Synced passkey' : 'Device passkey';
}
