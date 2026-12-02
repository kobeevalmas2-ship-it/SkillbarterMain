"use client";

import Link from "next/link";
import { memberProfileHref } from "@/lib/profile-links.mjs";

// Profile URLs contain only immutable member IDs, never an email address.
export default function MemberLink({ person, id, children, className = "" }) {
  const href = memberProfileHref(id || person);
  const label = children ?? person?.name ?? "—";
  if (!href) {
    return <span className={className}>{label}</span>;
  }
  return <Link href={href} className={`${className} underline-offset-4 hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4`}>
    {label}
  </Link>;
}
