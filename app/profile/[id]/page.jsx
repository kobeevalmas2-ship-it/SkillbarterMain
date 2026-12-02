import MemberProfile from "@/components/MemberProfile";

export const metadata = { title: "Профиль участника — SkillBarter" };

export default async function MemberProfilePage({ params }) {
  const { id } = await params;
  return <MemberProfile id={id} />;
}
