/** Only allow same-origin absolute paths as post-auth destinations. */
export function safeNext(value: string | null | undefined): string {
  if (!value) return "/chat";
  if (!value.startsWith("/") || value.startsWith("//")) return "/chat";
  if (value.startsWith("/login") || value.startsWith("/signup")) return "/chat";
  return value;
}
