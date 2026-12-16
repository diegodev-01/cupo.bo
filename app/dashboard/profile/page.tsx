import { Suspense } from "react";
import { ProfileForm } from "@/components/ProfileForm";
import { PushToggle } from "@/components/pwa/push-toggle";
import { ProfileSkeleton } from "@/components/skeletons";
import { requireUser } from "@/lib/auth";
import { loadOwnProfile } from "@/lib/profile";

const PATH = "/dashboard/profile";

async function ProfileContent() {
  const { db, user } = await requireUser(PATH);
  const profile = await loadOwnProfile(db, user.id);

  if (!profile) {
    return (
      <p role="alert" className="text-sm text-red-600 dark:text-red-400">
        No se pudo cargar tu perfil. Inténtalo de nuevo.
      </p>
    );
  }

  return (
    <ProfileForm
      email={profile.email || user.email || ""}
      fullName={profile.fullName}
      whatsappPhone={profile.whatsappPhone}
    />
  );
}

export default function ProfilePage() {
  return (
    <div className="flex flex-col gap-8 md:gap-10">
      <h1 className="text-2xl font-bold">Mi perfil</h1>
      <Suspense fallback={<ProfileSkeleton />}>
        <ProfileContent />
      </Suspense>
      <PushToggle />
    </div>
  );
}
