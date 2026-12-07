import { EmailedAccessPhoto } from "@/components/emailed-access-photo";

export const metadata = { title: "STOR24 access photo", robots: { index: false, follow: false }, referrer: "no-referrer" };

export default function EmailedAccessPhotoPage() {
  return <EmailedAccessPhoto />;
}
