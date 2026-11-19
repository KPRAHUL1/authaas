/**
 * Where to send the user after sign-in. Same-site relative paths only ("/x", never "//x",
 * "/\x" or absolute URLs), so it can never become an open redirect.
 */
export function safeReturnTo(value: string | null | undefined): string {
  if (!value || !value.startsWith('/')) return '/';
  if (value.startsWith('//') || value.startsWith('/\\') || /[\r\n\t]/.test(value)) return '/';
  return value;
}
