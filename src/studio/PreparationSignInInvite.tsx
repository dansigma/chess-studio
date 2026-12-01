import { tLibrary } from "@/src/i18n/library-strings";
import type { SiteLocale } from "@/src/i18n/locale";
import { tStudioChrome } from "@/src/i18n/studio-chrome-strings";

export function PreparationSignInInvite({ locale }: { locale: SiteLocale }) {
  return (
    <div className="flex flex-wrap items-center gap-2 border-t border-studio-border-subtle p-2 text-caption text-studio-muted">
      <p>{tLibrary(locale, "library.dossier.weapons.signInPrompt")}</p>
      <a href="/login?next=%2Fstudio"
        className="inline-flex h-7 items-center rounded-lg bg-studio-hover-strong px-2.5 text-dense font-medium text-studio-fg hover:bg-studio-selected">
        {tStudioChrome(locale, "chrome.account.signIn")}
      </a>
    </div>
  );
}
