import { Navigate } from "@tanstack/react-router";
import type { ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { authClient } from "@/lib/auth-client";

export function ProtectedRoute({ children }: { children: ReactNode }) {
  const session = authClient.useSession();

  // A failed session check (cold function, database hiccup, flaky mobile
  // network) is not a logout: the cookie may still be perfectly valid.
  // Only a successful check that returns no session sends the user to
  // login; errors offer a retry instead of forcing re-authentication.
  if (!session.isPending && !session.data && session.error) {
    return (
      <main className="grid min-h-svh place-items-center bg-background px-4 py-12">
        <div className="grid justify-items-center gap-4 text-center">
          <p className="text-muted-foreground text-sm">
            Não foi possível confirmar sua sessão. Verifique sua conexão e tente novamente.
          </p>
          <Button onClick={() => void session.refetch()}>Tentar novamente</Button>
        </div>
      </main>
    );
  }

  if (!session.isPending && !session.data) {
    return <Navigate to="/" replace />;
  }

  return children;
}
