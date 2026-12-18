"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import styles from "./StaffHeader.module.css";

const LINKS = [
  { href: "/requests", label: "견적 요청" },
  { href: "/quotes", label: "견적서" },
] as const;
const OWNER_LINK = { href: "/settings/integrations", label: "연동" } as const;

/** Owners also see 연동 (partner keys, stage 7). */
export function NavLinks({ isOwner = false }: { isOwner?: boolean }) {
  return <NavList pathname={usePathname()} isOwner={isOwner} />;
}

/** The links without knowing the current page: what shows until the pathname is known. */
export function NavList({
  pathname,
  isOwner = false,
}: {
  pathname: string | null;
  isOwner?: boolean;
}) {
  const links = isOwner ? [...LINKS, OWNER_LINK] : LINKS;
  return (
    <nav className={styles.nav} aria-label="주요 메뉴">
      {links.map((link) => (
        <Link
          key={link.href}
          href={link.href}
          className={styles.link}
          aria-current={pathname?.startsWith(link.href) ? "page" : undefined}
        >
          {link.label}
        </Link>
      ))}
    </nav>
  );
}
