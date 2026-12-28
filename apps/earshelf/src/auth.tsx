import { SignIn as SharedSignIn, useSession as useSharedSession, AuthProvider } from "@wells/auth";
import { authClient } from "./api";

export { AuthContext, useUser, AuthProvider, FinishoraOnboarding } from "@wells/auth";
export const useSession = () => useSharedSession(authClient);

export function SignIn({ onSkip }: { onSkip?: () => void }) {
  return (
    <SharedSignIn
      auth={authClient}
      brand="finishora"
      blurb="Your documents, read aloud. Sign in so your library follows you to every device. New accounts get 7 days of Pro, free."
      onSkip={onSkip}
      google={import.meta.env.VITE_GOOGLE_SIGNIN !== "off"}
    />
  );
}
