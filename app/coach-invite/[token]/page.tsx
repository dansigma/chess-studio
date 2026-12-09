import { redirect } from "next/navigation";
import { InviteResult } from "@/src/admin/InviteResult";
import { SiteHeader } from "@/src/site/SiteHeader";
import { MAIN_CONTENT_ID } from "@/src/site/SkipLink";
import { loginHref } from "@/src/lib/auth/redirect-path";
import { createServerSupabase } from "@/src/lib/supabase/server";

export const dynamic = "force-dynamic";

export const metadata = {
  robots: { index: false, follow: false },
};

export default async function CoachInvitePage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const supabase = await createServerSupabase();
  const { data } = supabase ? await supabase.auth.getUser() : { data: { user: null } };
  const user = data?.user;
  if (!user) {
    // SIG-1760: land on the sign-up tab — a new invitee needs an account.
    redirect(loginHref(`/coach-invite/${token}`, "signup"));
  }
  return (
    <div className="min-h-full bg-studio-bg text-studio-fg">
      <SiteHeader />
      <main id={MAIN_CONTENT_ID} tabIndex={-1} className="mx-auto max-w-lg px-4 py-10 outline-none">
        <InviteResult token={token} userEmail={user.email ?? ""} />
      </main>
    </div>
  );
}
