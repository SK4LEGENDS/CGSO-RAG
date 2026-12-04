import { RequireAuth } from "@/components/auth/require-auth";
import { CommandPalette } from "@/components/command-palette";

export default function AppLayout({ children }: { children: React.ReactNode }) {
  return (
    <RequireAuth>
      {children}
      <CommandPalette />
    </RequireAuth>
  );
}
